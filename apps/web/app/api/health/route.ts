import { NextResponse } from 'next/server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const startedAt = Date.now()

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL
const SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY

type Check = 'ok' | 'missing' | 'unreachable' | 'degraded'

/**
 * Public liveness/readiness probe. Reports whether the app can reach the
 * services it depends on, and never includes configuration values.
 */
export async function GET() {
  const checks: Record<string, Check> = {
    app: 'ok',
    database: 'missing',
  }

  if (SUPABASE_URL && SUPABASE_ANON_KEY) {
    try {
      const res = await fetch(`${SUPABASE_URL}/auth/v1/health`, {
        headers: { apikey: SUPABASE_ANON_KEY },
        cache: 'no-store',
        signal: AbortSignal.timeout(4000),
      })
      checks.database = res.ok ? 'ok' : 'degraded'
    } catch {
      checks.database = 'unreachable'
    }
  }

  const healthy = checks.app === 'ok' && checks.database === 'ok'

  return NextResponse.json(
    {
      status: healthy ? 'ok' : 'degraded',
      checks,
      uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
      timestamp: new Date().toISOString(),
    },
    {
      status: healthy ? 200 : 503,
      headers: { 'Cache-Control': 'no-store' },
    }
  )
}
