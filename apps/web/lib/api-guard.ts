import { NextResponse } from 'next/server'
import type { User } from '@supabase/supabase-js'
import { createClient } from '@/lib/supabase/server'

/**
 * Shared server-side guards for route handlers.
 *
 * Authorization must never read `user_metadata`: a signed-in user can rewrite
 * their own with `supabase.auth.updateUser()`. Only `app_metadata` (writable by
 * the service role alone) or the server-side ADMIN_USER_IDS list count.
 */

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function getSessionUser(): Promise<User | null> {
  try {
    const supabase = await createClient()
    const { data: { user }, error } = await supabase.auth.getUser()
    return error ? null : user
  } catch {
    return null
  }
}

export function isAdminUser(user: Pick<User, 'id' | 'app_metadata'> | null | undefined): boolean {
  if (!user) return false
  if (user.app_metadata?.role === 'admin') return true
  const allowed = (process.env.ADMIN_USER_IDS || '')
    .split(',')
    .map((id) => id.trim().toLowerCase())
    .filter((id) => UUID_RE.test(id))
  return allowed.includes(user.id.toLowerCase())
}

type Guard = { user: User; denied?: undefined } | { user?: undefined; denied: NextResponse }

export async function requireUser(message = 'Unauthorized'): Promise<Guard> {
  const user = await getSessionUser()
  if (!user) return { denied: NextResponse.json({ error: message }, { status: 401 }) }
  return { user }
}

export async function requireAdmin(): Promise<Guard> {
  const session = await requireUser()
  if (session.denied) return session
  if (!isAdminUser(session.user)) {
    return { denied: NextResponse.json({ error: 'Forbidden' }, { status: 403 }) }
  }
  return session
}

/** Client address. Vercel overwrites these headers, so callers cannot spoof them there. */
export function getClientIp(request: Request): string {
  return (
    request.headers.get('x-vercel-forwarded-for')?.split(',')[0]?.trim() ||
    request.headers.get('x-real-ip')?.trim() ||
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    '0.0.0.0'
  )
}

const buckets = new Map<string, { count: number; resetAt: number }>()

/**
 * Fixed-window limiter held in memory, so each server instance counts on its
 * own. It blunts bursts; it is not a global quota.
 */
export function takeRateLimit(key: string, limit: number, windowMs: number): boolean {
  const now = Date.now()
  if (buckets.size > 5000) {
    for (const [k, v] of buckets) if (now > v.resetAt) buckets.delete(k)
    if (buckets.size > 5000) buckets.clear()
  }
  const entry = buckets.get(key)
  if (!entry || now > entry.resetAt) {
    buckets.set(key, { count: 1, resetAt: now + windowMs })
    return true
  }
  entry.count += 1
  return entry.count <= limit
}

export function tooManyRequests(message = 'Too many requests. Please wait a moment and try again.') {
  return NextResponse.json({ error: message }, { status: 429, headers: { 'Retry-After': '60' } })
}

/** Log the real cause for us; give the caller a message with no internals in it. */
export function serverError(context: string, error: unknown, message = 'Something went wrong', status = 500) {
  console.error(`${context}:`, error)
  return NextResponse.json({ error: message }, { status })
}

/** Parse a paging number, clamped, so NaN and negatives never reach a query. */
export function intParam(value: string | null, fallback: number, min: number, max: number): number {
  const n = Number.parseInt(value ?? '', 10)
  return Number.isFinite(n) ? Math.min(Math.max(n, min), max) : fallback
}

/** Reduce free text to characters that mean nothing in a PostgREST filter string. */
export function safeFilterText(value: string, max = 80): string {
  return value.replace(/[^\p{L}\p{N}\s@+-]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, max)
}
