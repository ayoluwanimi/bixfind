import { NextResponse } from 'next/server'
import { initializePayment, toKobo } from '@bixfind/core'
import { requireUser, serverError, takeRateLimit, tooManyRequests, UUID_RE } from '@/lib/api-guard'
import { db } from '@/lib/db/supabase-db'

export const runtime = 'nodejs'

export async function POST(request: Request) {
  const { user, denied } = await requireUser()
  if (denied) return denied
  if (!takeRateLimit(`pay:${user.id}`, 10, 60_000)) return tooManyRequests()
  try {
    const bookingId = String((await request.json().catch(() => null))?.bookingId || '')
    if (!UUID_RE.test(bookingId)) {
      return NextResponse.json({ error: 'bookingId is required' }, { status: 400 })
    }

    const { data: booking } = await db
      .from('bookings')
      .select('customer_id, provider_id, total_amount, currency, status, escrow_state')
      .eq('id', bookingId)
      .maybeSingle()

    if (!booking || booking.customer_id !== user.id) {
      return NextResponse.json({ error: 'Booking not found' }, { status: 404 })
    }
    if (booking.escrow_state || !['PENDING', 'CONFIRMED'].includes(String(booking.status).toUpperCase())) {
      return NextResponse.json({ error: 'This booking is not waiting for payment' }, { status: 409 })
    }
    const amountKobo = toKobo(Number(booking.total_amount) * 100)
    if (amountKobo <= 0 || (booking.currency || 'NGN') !== 'NGN' || !user.email) {
      return NextResponse.json({ error: 'This booking cannot be paid online' }, { status: 409 })
    }

    const reference = `BIXFIND_${crypto.randomUUID()}`
    const result = await initializePayment({
      email: user.email,
      amount: amountKobo,
      reference,
      metadata: { bookingId, customerId: user.id, providerId: booking.provider_id, paymentType: 'booking' },
    })

    return NextResponse.json({
      authorizationUrl: result.data.authorization_url,
      reference,
      accessCode: result.data.access_code,
    })
  } catch (error) {
    return serverError('POST /api/payments/paystack/initialize', error, 'Failed to start the payment')
  }
}
