import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getClientIp, serverError, takeRateLimit, tooManyRequests, UUID_RE } from '@/lib/api-guard'
import { NextResponse } from 'next/server'

const WINDOW_MINUTES = 5
// Per address + account: stops guessing without letting a stranger lock you out.
const MAX_PER_PAIR = 5
// Per address across accounts, and per account across addresses.
const MAX_PER_IP = 30
const MAX_PER_ACCOUNT = 50

type Admin = ReturnType<typeof createAdminClient>

function getAdmin(): Admin | null {
  return process.env.SUPABASE_SERVICE_ROLE_KEY ? createAdminClient() : null
}

async function audit(admin: Admin | null, action: string, userId: string, email: string, details: string, ip: string, ua: string) {
  if (!admin) return
  const { error } = await admin.from('audit_logs').insert({
    action,
    profile_id: null,
    entity_type: 'auth',
    entity_id: UUID_RE.test(userId) ? userId : null,
    new_values: { details, userName: email },
    ip_address: ip,
    user_agent: ua,
    metadata: { source: 'auth_login', userName: email, userIdentifier: userId },
  })
  if (error) console.error('audit log insert failed:', error.message)
}

async function recentFailures(admin: Admin, since: string, match: Record<string, string>): Promise<number> {
  const { count } = await admin
    .from('login_attempts')
    .select('id', { count: 'exact', head: true })
    .match(match)
    .eq('success', false)
    .gte('attempt_time', since)
  return count ?? 0
}

export async function POST(request: Request) {
  try {
    const ip = getClientIp(request)
    if (!takeRateLimit(`login:${ip}`, 30, 60_000)) return tooManyRequests()

    const body = await request.json().catch(() => null)
    const email = typeof body?.email === 'string' ? body.email.toLowerCase().trim().slice(0, 254) : ''
    const password = typeof body?.password === 'string' ? body.password : ''
    if (!email || !password || password.length > 200) {
      return NextResponse.json({ error: 'Email and password are required' }, { status: 400 })
    }

    const ua = (request.headers.get('user-agent') || '').slice(0, 500)
    const admin = getAdmin()

    if (admin) {
      const since = new Date(Date.now() - WINDOW_MINUTES * 60_000).toISOString()
      const [pair, byIp, byAccount] = await Promise.all([
        recentFailures(admin, since, { email, ip_address: ip }),
        recentFailures(admin, since, { ip_address: ip }),
        recentFailures(admin, since, { email }),
      ])
      if (pair >= MAX_PER_PAIR || byIp >= MAX_PER_IP || byAccount >= MAX_PER_ACCOUNT) {
        await audit(admin, 'login_locked', email, email, 'Login blocked after repeated failures', ip, ua)
        return tooManyRequests(`Too many failed attempts. Try again in ${WINDOW_MINUTES} minutes.`)
      }
    }

    const supabase = await createClient()
    const { data, error } = await supabase.auth.signInWithPassword({ email, password })

    if (error) {
      if (admin) {
        await Promise.all([
          admin.from('login_attempts').insert({ email, ip_address: ip, success: false }),
          audit(admin, 'login_failed', email, email, `Failed login: ${error.message}`, ip, ua),
        ])
      }
      // One message for every cause, so this never reveals which emails exist.
      return NextResponse.json({ error: 'Invalid email or password' }, { status: 401 })
    }

    if (admin) {
      // The suspend button in the admin panel only flips this flag, so honour it here.
      const { data: account } = await admin.from('users').select('is_suspended').eq('id', data.user.id).maybeSingle()
      if (account?.is_suspended) {
        await supabase.auth.signOut()
        await audit(admin, 'login_suspended', data.user.id, email, 'Suspended account tried to sign in', ip, ua)
        return NextResponse.json({ error: 'This account is suspended. Contact support.' }, { status: 403 })
      }
      await Promise.all([
        admin.from('login_attempts').insert({ email, ip_address: ip, success: true }),
        audit(admin, 'login', data.user.id, email, 'Successful login', ip, ua),
      ])
    }

    // The session itself lives in the auth cookies set above. The page only
    // needs to know it is signed in, so no token or refresh token goes in the body.
    return NextResponse.json({
      success: true,
      user: data.user,
      session: { access_token: 'cookie', expires_at: data.session.expires_at },
    })
  } catch (error) {
    return serverError('login', error, 'Failed to process login')
  }
}
