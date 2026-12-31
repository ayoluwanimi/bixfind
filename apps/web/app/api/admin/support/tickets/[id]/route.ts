import { requireAdmin, serverError } from '@/lib/api-guard'
import { NextResponse } from 'next/server'
import { getTicketById, updateTicket, addReply } from '@/lib/support-store'

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { denied } = await requireAdmin()
  if (denied) return denied
  try {
    const { id } = await params
    const ticket = getTicketById(id)
    if (!ticket) return NextResponse.json({ error: 'Ticket not found' }, { status: 404 })
    return NextResponse.json({ success: true, ticket })
  } catch (error) {
    return serverError('admin ticket read', error, 'Failed to fetch ticket')
  }
}

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { denied } = await requireAdmin()
  if (denied) return denied
  try {
    const { id } = await params
    const body = await request.json()
    const { status, priority, reply, replyAuthorEmail, replyAuthorName, isAdmin } = body

    if (reply) {
      const updated = addReply(id, {
        body: reply,
        authorEmail: replyAuthorEmail || 'admin@bixfind.indevs.in',
        authorName: replyAuthorName || 'Support Team',
        isAdmin: isAdmin ?? true,
      })
      if (!updated) return NextResponse.json({ error: 'Ticket not found' }, { status: 404 })
      return NextResponse.json({ success: true, ticket: updated })
    }

    if (status || priority) {
      const updated = updateTicket(id, { ...(status && { status }), ...(priority && { priority }) })
      if (!updated) return NextResponse.json({ error: 'Ticket not found' }, { status: 404 })
      return NextResponse.json({ success: true, ticket: updated })
    }

    return NextResponse.json({ error: 'No updates provided' }, { status: 400 })
  } catch (error) {
    return serverError('admin ticket update', error, 'Failed to update ticket')
  }
}
