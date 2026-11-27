import { createAdminClient } from '@/lib/supabase/admin'
import { NextResponse } from 'next/server'

export const runtime = 'nodejs'

/** Only the funnel events we actually report on. */
const ALLOWED = new Set(['page_view', 'signup', 'search', 'contact_click'])

const clip = (value: unknown, max: number) => (typeof value === 'string' ? value.slice(0, max) : null)

/**
 * Records one anonymous product event. Deliberately stores no IP address, no
 * cookie and no user id: the baseline we need is how many visits, sign-ups,
 * searches and contact taps happen, not who made them.
 */
export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => null)
    const name = clip(body?.name, 40)

    if (!name || !ALLOWED.has(name)) {
      return NextResponse.json({ ok: false }, { status: 400 })
    }

    const admin = createAdminClient()
    const { data, error } = await admin
      .from('analytics_events')
      .insert({
        name,
        path: clip(body?.path, 200),
        detail: clip(body?.detail, 120),
      })
      .select('id')
      .single()

    if (error) {
      console.error('analytics insert failed:', error.message)
      return NextResponse.json({ ok: false }, { status: 500 })
    }

    return NextResponse.json({ ok: true, id: data.id })
  } catch {
    return NextResponse.json({ ok: false }, { status: 400 })
  }
}
