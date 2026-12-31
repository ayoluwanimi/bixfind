import { serverError, takeRateLimit, tooManyRequests } from '@/lib/api-guard'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { NextResponse } from 'next/server'

export const runtime = 'nodejs'

const TEXT_FIELDS = [
  'kyc_full_name', 'kyc_dob', 'kyc_phone', 'kyc_address', 'kyc_city', 'kyc_state', 'kyc_country',
  'kyc_business_name', 'kyc_id_type', 'kyc_id_number', 'kyc_reg_number', 'kyc_business_address', 'kyc_tax_id',
] as const
const FILE_FIELDS = ['kyc_id_document', 'kyc_selfie', 'kyc_utility_bill'] as const
// 5 MB of file, as base64 text.
const MAX_FILE_CHARS = 7_000_000

/** An admin opens these files, so only real pictures and PDFs get in: never a link or a script. */
function isDocument(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= MAX_FILE_CHARS &&
    /^data:(image\/(jpeg|png|webp)|application\/pdf);base64,[A-Za-z0-9+/]+={0,2}$/.test(value)
  )
}

export async function GET() {
  try {
    const supabase = await createClient()
    const { data: { user }, error: authErr } = await supabase.auth.getUser()
    if (authErr || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const admin = createAdminClient()
    const { data, error } = await admin
      .from('users')
      .select('*')
      .eq('id', user.id)
      .limit(1)
      .single()

    if (error || !data) {
      return NextResponse.json({ kyc_status: 'not_submitted' })
    }

    return NextResponse.json({
      kyc_status: data.kyc_status || 'not_submitted',
      kyc_full_name: data.kyc_full_name,
      kyc_dob: data.kyc_dob,
      kyc_phone: data.kyc_phone,
      kyc_address: data.kyc_address,
      kyc_city: data.kyc_city,
      kyc_state: data.kyc_state,
      kyc_country: data.kyc_country,
      kyc_id_type: data.kyc_id_type,
      kyc_id_number: data.kyc_id_number,
      kyc_id_document: data.kyc_id_document,
      kyc_selfie: data.kyc_selfie,
      kyc_nin_number: data.kyc_nin_number,
      kyc_reg_number: data.kyc_reg_number,
      kyc_business_address: data.kyc_business_address,
      kyc_tax_id: data.kyc_tax_id,
      kyc_utility_bill: data.kyc_utility_bill,
      kyc_business_name: data.kyc_business_name,
      kyc_rejection_reason: data.kyc_rejection_reason,
      kyc_verified_at: data.kyc_verified_at,
      kyc_submitted_at: data.kyc_submitted_at,
    })
  } catch {
    return NextResponse.json({ kyc_status: 'not_submitted' })
  }
}

export async function POST(request: Request) {
  try {
    const supabase = await createClient()
    const { data: { user }, error: authErr } = await supabase.auth.getUser()
    if (authErr || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    if (!takeRateLimit(`kyc:${user.id}`, 5, 10 * 60_000)) return tooManyRequests()
    const body = await request.json().catch(() => null)
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ error: 'Check your details and try again' }, { status: 400 })
    }

    const admin = createAdminClient()
    const { data: current } = await admin.from('users').select('kyc_status').eq('id', user.id).maybeSingle()
    if (current?.kyc_status === 'verified') {
      return NextResponse.json({ error: 'You are already verified. Contact support to change your details.' }, { status: 409 })
    }

    const update: Record<string, string | null> = {
      kyc_status: 'pending',
      kyc_submitted_at: new Date().toISOString(),
    }
    for (const field of TEXT_FIELDS) {
      update[field] = body[field] ? String(body[field]).trim().slice(0, 300) : null
    }
    for (const field of FILE_FIELDS) {
      if (body[field] && !isDocument(body[field])) {
        return NextResponse.json({ error: 'Documents must be JPG, PNG, WebP or PDF files under 5 MB' }, { status: 400 })
      }
      update[field] = body[field] || null
    }

    const { error } = await admin
      .from('users')
      .update(update)
      .eq('id', user.id)

    if (error) {
      return serverError('kyc submit', error, 'Could not submit your verification')
    }

    return NextResponse.json({ success: true, status: 'pending' })
  } catch (err) {
    return serverError('kyc submit', err, 'Could not submit your verification')
  }
}
