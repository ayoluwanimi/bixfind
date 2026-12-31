import { NextResponse } from 'next/server'
import { requireUser, takeRateLimit, tooManyRequests } from '@/lib/api-guard'
import { ledgerResponse, settleBookingPayment } from '@/lib/payments/ledger'

export const runtime = 'nodejs'

export async function GET(_request: Request, { params }: { params: Promise<{ reference: string }> }) {
  const { user, denied } = await requireUser()
  if (denied) return denied
  if (!takeRateLimit(`verify:${user.id}`, 20, 60_000)) return tooManyRequests()
  try {
    const { reference } = await params
    if (!/^BIXFIND_[\w-]{8,80}$/.test(reference)) {
      return NextResponse.json({ error: 'Payment not found' }, { status: 404 })
    }
    return NextResponse.json(await settleBookingPayment(reference, user.id))
  } catch (error) {
    return ledgerResponse('GET /api/payments/paystack/verify', error, 'Payment verification failed')
  }
}
