import { UUID_RE, getClientIp, intParam, requireAdmin, safeFilterText, serverError } from '@/lib/api-guard'
import { createAdminClient } from '@/lib/supabase/admin'
import { NextResponse } from 'next/server'

export async function POST(request: Request) {
  try {
    const { user, denied } = await requireAdmin()
    if (denied) return denied

    const body = await request.json()
    const action = String(body?.action || '').slice(0, 100)
    const details = String(body?.details || '').slice(0, 2000)
    if (!action) {
      return NextResponse.json({ error: 'action required' }, { status: 400 })
    }
    // Who did it comes from the session. The body only names the subject.
    const subject = String(body?.userId || '').slice(0, 100)
    const actorName = user.email || user.id

    const admin = createAdminClient()
    const { data, error } = await admin
      .from('audit_logs')
      .insert({
        action,
        profile_id: user.id,
        entity_type: 'auth',
        entity_id: UUID_RE.test(subject) ? subject : null,
        new_values: { details, userName: actorName },
        ip_address: getClientIp(request),
        user_agent: (request.headers.get('user-agent') || '').slice(0, 500),
        metadata: { source: 'admin_dashboard', userName: actorName, userIdentifier: user.id, subject },
      })
      .select()
      .single()

    if (error) return serverError('audit log insert', error, 'Failed to create audit log')
    return NextResponse.json({ data })
  } catch (err) {
    return NextResponse.json({ error: 'Failed to create audit log' }, { status: 500 })
  }
}

export async function GET(request: Request) {
  try {
    const { denied } = await requireAdmin()
    if (denied) return denied

    const { searchParams } = new URL(request.url)
    const limit = intParam(searchParams.get('limit'), 100, 1, 500)
    const offset = intParam(searchParams.get('offset'), 0, 0, 1_000_000)
    const action = searchParams.get('action')
    const search = safeFilterText(searchParams.get('search') || '')

    const admin = createAdminClient()
    let query = admin
      .from('audit_logs')
      .select('*', { count: 'exact' })

    if (action && action !== 'all') {
      query = query.eq('action', action)
    }
    if (search) {
      query = query.or(
        `action.ilike.%${search}%,metadata->>userName.ilike.%${search}%,new_values->>details.ilike.%${search}%`
      )
    }

    query = query.order('created_at', { ascending: false }).range(offset, offset + limit - 1)

    const { data, error, count } = await query
    if (error) return serverError('audit log read', error, 'Failed to fetch audit logs')
    return NextResponse.json({ data: data || [], count: count || 0 })
  } catch (err) {
    return NextResponse.json({ error: 'Failed to fetch audit logs' }, { status: 500 })
  }
}
