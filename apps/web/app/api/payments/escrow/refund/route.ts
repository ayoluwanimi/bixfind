import { NextResponse } from 'next/server'
import { isAdminUser, requireUser, UUID_RE } from '@/lib/api-guard'
import { db } from '@/lib/db/supabase-db'
import { ledgerResponse, refundEscrow } from '@/lib/payments/ledger'

export const runtime = 'nodejs'

/**
 * Gives a held payment back. The provider or an admin may do it. A customer
 * gets one by cancelling (PATCH /api/bookings/[id]), which also checks that
 * the work has not started.
 */
export async function POST(request: Request) {
  const { user, denied } = await requireUser()
  if (denied) return denied
  try {
    const body = await request.json().catch(() => null)
    const bookingId = String(body?.bookingId || '')
    const reason = String(body?.reason || '').trim().slice(0, 500)
    if (!UUID_RE.test(bookingId) || !reason) {
      return NextResponse.json({ error: 'bookingId and reason required' }, { status: 400 })
    }
    const { data: booking } = await db.from('bookings').select('provider_id').eq('id', bookingId).maybeSingle()
    if (!booking) return NextResponse.json({ error: 'Booking not found' }, { status: 404 })
    if (booking.provider_id !== user.id && !isAdminUser(user)) {
      return NextResponse.json({ error: 'Cancel the booking to get your money back' }, { status: 403 })
    }
    return NextResponse.json(await refundEscrow(bookingId, reason))
  } catch (error) {
    return ledgerResponse('POST /api/payments/escrow/refund', error, 'Could not refund the payment')
  }
}
