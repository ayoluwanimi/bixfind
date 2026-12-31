import { NextResponse } from 'next/server'
import { UUID_RE } from '@/lib/api-guard'
import { createAdminClient } from '@/lib/supabase/admin'

export const runtime = 'nodejs'

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params
    if (!UUID_RE.test(id)) return NextResponse.json({ data: null, error: 'Not found' }, { status: 404 })
    const admin = createAdminClient()

    const { data, error } = await admin
      .from('services')
      .select('*')
      .eq('id', id)
      .maybeSingle()

    // A service its provider switched off is not public.
    if (error || !data || data.is_active === false) {
      return NextResponse.json({ data: null, error: 'Not found' }, { status: 404 })
    }

    const { metadata: _private, ...service } = data
    return NextResponse.json({ data: service })
  } catch {
    return NextResponse.json({ data: null }, { status: 500 })
  }
}
