import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getClientIp, serverError, takeRateLimit, tooManyRequests } from '@/lib/api-guard'
import { createClient } from '@/lib/supabase/server'
import { createTicket, getAllTickets } from '@/lib/support-store'

const ticketSchema = z.object({
  subject: z.string().trim().min(1).max(200),
  message: z.string().trim().min(1).max(5000),
  userName: z.string().trim().min(1).max(120),
  userEmail: z.string().trim().email().max(254),
  userPhone: z.string().trim().max(30).optional(),
  category: z.string().trim().max(60).optional(),
})

export async function GET() {
  try {
    const supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const allTickets = getAllTickets()
    const userTickets = allTickets.filter(
      t => t.userEmail === user.email
    )

    return NextResponse.json({ success: true, tickets: userTickets })
  } catch (error) {
    return serverError('tickets read', error, 'Failed to fetch tickets')
  }
}

export async function POST(request: Request) {
  try {
    if (!takeRateLimit(`ticket:${getClientIp(request)}`, 5, 10 * 60_000)) return tooManyRequests()
    const parsed = ticketSchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) {
      return NextResponse.json({ error: 'Subject, message, name, and a valid email are required' }, { status: 400 })
    }

    const ticket = createTicket(parsed.data)

    return NextResponse.json({ success: true, ticket }, { status: 201 })
  } catch (error) {
    return serverError('ticket create', error, 'Failed to create ticket')
  }
}
