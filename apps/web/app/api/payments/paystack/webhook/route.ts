import { createHmac, timingSafeEqual } from 'node:crypto'
import { NextResponse } from 'next/server'
import { EntryType } from '@bixfind/core'
import { serverError } from '@/lib/api-guard'
import { db } from '@/lib/db/supabase-db'
import { LedgerError, reversePayout, settleBookingPayment } from '@/lib/payments/ledger'

export const runtime = 'nodejs'

function signatureMatches(rawBody: string, signature: string | null, secret: string): boolean {
  const expected = Buffer.from(createHmac('sha512', secret).update(rawBody).digest('hex'))
  const given = Buffer.from(signature ?? '')
  return expected.length === given.length && timingSafeEqual(expected, given)
}

export async function POST(request: Request) {
  const secret = process.env.PAYSTACK_SECRET_KEY
  if (!secret) return NextResponse.json({ error: 'Payments are not configured' }, { status: 503 })

  try {
    const rawBody = await request.text()
    if (!signatureMatches(rawBody, request.headers.get('x-paystack-signature'), secret)) {
      return NextResponse.json({ error: 'Invalid signature' }, { status: 401 })
    }

    const { event, data } = JSON.parse(rawBody) as { event?: string; data?: Record<string, unknown> }
    const reference = typeof data?.reference === 'string' ? data.reference : ''

    if (reference && event === 'charge.success') {
      try {
        await settleBookingPayment(reference)
      } catch (error) {
        // Retrying will not change these, so accept the event and leave a trace
        // for a person to look at. Anything else returns 500 and is sent again.
        if (!(error instanceof LedgerError)) throw error
        console.error(`paystack charge ${reference} needs review:`, error.code)
      }
    } else if (reference && event === 'transfer.success') {
      const { data: entry } = await db
        .from('wallet_entries')
        .select('id, metadata')
        .eq('reference_type', 'payout')
        .eq('reference_id', reference)
        .eq('entry_type', EntryType.PAYOUT)
        .maybeSingle()
      if (entry) {
        const metadata = { ...(entry.metadata as Record<string, unknown> | null), transferStatus: 'success' }
        await db.from('wallet_entries').update({ metadata }).eq('id', entry.id)
      }
    } else if (reference && (event === 'transfer.failed' || event === 'transfer.reversed')) {
      await reversePayout(reference)
    }

    return NextResponse.json({ received: true })
  } catch (error) {
    return serverError('POST /api/payments/paystack/webhook', error, 'Webhook processing failed')
  }
}
