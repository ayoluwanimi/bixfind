import { createAdminClient } from '@/lib/supabase/admin'
import { NextResponse } from 'next/server'

export const runtime = 'nodejs'

/** Only the funnel events we actually report on. */
const ALLOWED = new Set(['page_view', 'signup', 'search', 'contact_click'])

const clip = (value: unknown, max: number) => (typeof value === 'string' ? value.slice(0, max) : null)

/**
 * This endpoint writes with the service-role key and is anonymous by design,
 * so it needs a ceiling. Per-instance, per-address: generous for real
 * browsing, useless as a way to flood the audit log.
 */
const WINDOW_MS = 60_000
const MAX_PER_WINDOW = 60
const hits = new Map<string, number[]>()

function withinLimit(key: string): boolean {
  const now = Date.now()
  const recent = (hits.get(key) || []).filter((t) => now - t < WINDOW_MS)
  if (recent.length >= MAX_PER_WINDOW) {
    hits.set(key, recent)
    return false
  }
  recent.push(now)
  hits.set(key, recent)
  if (hits.size > 5000) {
    for (const [k, v] of hits) {
      if (!v.some((t) => now - t < WINDOW_MS)) hits.delete(k)
    }
  }
  return true
}

/**
 * Records one anonymous product event, appended to audit_logs with
 * action = 'analytics' and the event name in entity_type.
 *
 * A dedicated table would read better, but this project has no way to run a
 * schema migration against the hosted database, and audit_logs is already an
 * append-only event log with a nullable owner and a jsonb metadata column.
 * Nothing identifying a visitor is stored: no address, no browser, no user id.
 */
export async function POST(request: Request) {
  try {
    const forwarded = request.headers.get('x-forwarded-for') || ''
    const address = forwarded.split(',')[0].trim() || request.headers.get('x-real-ip') || 'unknown'
    if (!withinLimit(address)) {
      return NextResponse.json({ ok: false, error: 'rate_limited' }, { status: 429 })
    }

    const body = await request.json().catch(() => null)
    const name = clip(body?.name, 40)

    if (!name || !ALLOWED.has(name)) {
      return NextResponse.json({ ok: false }, { status: 400 })
    }

    const admin = createAdminClient()
    const { data, error } = await admin
      .from('audit_logs')
      .insert({
        action: 'analytics',
        entity_type: name,
        metadata: {
          path: clip(body?.path, 200),
          detail: clip(body?.detail, 120),
        },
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
