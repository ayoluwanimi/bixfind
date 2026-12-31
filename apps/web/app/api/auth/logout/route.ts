import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getClientIp, serverError } from '@/lib/api-guard'
import { NextResponse } from 'next/server'

function getAdmin() {
  try {
    if (!process.env.SUPABASE_SERVICE_ROLE_KEY) return null
    return createAdminClient()
  } catch {
    return null
  }
}

export async function POST(request: Request) {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    const admin = getAdmin()

    const { error } = await supabase.auth.signOut()

    if (error) {
      if (admin && user) {
        const ip = getClientIp(request)
        const { error: auditErr } = await admin.from('audit_logs').insert({
          action: 'logout_failed',
          profile_id: user.id,
          entity_type: 'auth',
          entity_id: user.id,
          new_values: { details: `Logout failed: ${error.message}`, userName: user.email },
          ip_address: ip,
          user_agent: request.headers.get('user-agent') || '',
          metadata: { source: 'auth_logout', userName: user.email, userIdentifier: user.id },
        })
        if (auditErr) console.error('audit log insert failed:', auditErr.message)
      }
      return NextResponse.json({ error: 'Failed to log out' }, { status: 500 })
    }

    if (admin && user) {
      const ip = getClientIp(request)
      const { error: auditErr } = await admin.from('audit_logs').insert({
        action: 'logout',
        profile_id: user.id,
        entity_type: 'auth',
        entity_id: user.id,
        new_values: { details: 'User logged out', userName: user.email },
        ip_address: ip,
        user_agent: request.headers.get('user-agent') || '',
        metadata: { source: 'auth_logout', userName: user.email, userIdentifier: user.id },
      })
      if (auditErr) console.error('audit log insert failed:', auditErr.message)
    }

    return NextResponse.json({ success: true })
  } catch (error) {
    return serverError('logout', error, 'Failed to log out')
  }
}
