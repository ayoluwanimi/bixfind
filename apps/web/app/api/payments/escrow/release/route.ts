import { NextResponse } from 'next/server'
import { isAdminUser, requireUser, UUID_RE } from '@/lib/api-guard'
import { db } from '@/lib/db/supabase-db'
import { ledgerResponse, releaseEscrow } from '@/lib/payments/ledger'

export const runtime = 'nodejs'

/** Pays the provider. Only the customer who paid, or an admin, may do it. */
export async function POST(request: Request) {
  const { user, denied } = await requireUser()
  if (denied) return denied
  try {
    const bookingId = String((await request.json().catch(() => null))?.bookingId || '')
    if (!UUID_RE.test(bookingId)) {
      return NextResponse.json({ error: 'bookingId required' }, { status: 400 })
    }
    const { data: booking } = await db.from('bookings').select('customer_id').eq('id', bookingId).maybeSingle()
    if (!booking) return NextResponse.json({ error: 'Booking not found' }, { status: 404 })
    if (booking.customer_id !== user.id && !isAdminUser(user)) {
      return NextResponse.json({ error: 'Only the customer can release this payment' }, { status: 403 })
    }
    return NextResponse.json(await releaseEscrow(bookingId))
  } catch (error) {
    return ledgerResponse('POST /api/payments/escrow/release', error, 'Could not release the payment')
  }
}
