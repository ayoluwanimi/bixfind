import { NextResponse } from 'next/server'
import { calculatePlatformFee, calculateProviderShare, toKobo, verifyPayment } from '@bixfind/core'
import type { Kobo } from '@bixfind/core'
import { db } from '@/lib/db/supabase-db'

/**
 * Every money movement goes through one database function that locks the row,
 * checks the balance and records the reference in a single transaction
 * (supabase/migrations/20261231000100_payment_ledger.sql). If those functions
 * are missing the call fails and no money moves.
 */

const MESSAGES: Record<string, [message: string, status: number]> = {
  booking_not_found: ['Booking not found', 404],
  booking_already_paid: ['This booking has already been paid for', 409],
  amount_mismatch: ['The amount paid does not match this booking', 409],
  escrow_not_held: ['There is no held payment on this booking', 409],
  insufficient_balance: ['Insufficient balance', 400],
  wallet_frozen: ['This wallet is frozen. Contact support.', 403],
  payment_not_successful: ['This payment has not gone through', 402],
  payment_not_for_booking: ['This payment is not for a Bixfind booking', 400],
  not_your_payment: ['Payment not found', 404],
}

export class LedgerError extends Error {
  constructor(public readonly code: string) {
    super(code)
    this.name = 'LedgerError'
  }
}

export function ledgerResponse(context: string, error: unknown, fallback: string) {
  const known = error instanceof LedgerError ? MESSAGES[error.code] : undefined
  if (known) return NextResponse.json({ error: known[0] }, { status: known[1] })
  console.error(`${context}:`, error)
  return NextResponse.json({ error: fallback }, { status: 500 })
}

async function call<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await db.rpc(fn, args)
  if (error) {
    if (error.message in MESSAGES) throw new LedgerError(error.message)
    throw new Error(`${fn} failed: ${error.message}`)
  }
  return data as T
}

/**
 * Confirm a card payment with Paystack and put it in escrow. The page the
 * customer returns to and the webhook both end up here, in either order; the
 * second one changes nothing.
 */
export async function settleBookingPayment(reference: string, customerId?: string) {
  const payment = await verifyPayment(reference)
  const bookingId = payment.metadata?.bookingId
  if (typeof bookingId !== 'string') throw new LedgerError('payment_not_for_booking')

  if (customerId) {
    const { data: booking } = await db.from('bookings').select('customer_id').eq('id', bookingId).maybeSingle()
    if (booking?.customer_id !== customerId) throw new LedgerError('not_your_payment')
  }
  if (payment.status !== 'success') throw new LedgerError('payment_not_successful')
  if (payment.currency !== 'NGN' || payment.reference !== reference) throw new LedgerError('amount_mismatch')

  const entry = await call<{ id: string }>('hold_booking_payment', {
    p_booking_id: bookingId,
    p_reference: reference,
    p_amount_kobo: payment.amount,
  })
  return { verified: true, entryId: entry.id, amount: payment.amount }
}

export async function releaseEscrow(bookingId: string): Promise<{ platformFeeKobo: Kobo; providerShareKobo: Kobo }> {
  const { data: booking } = await db.from('bookings').select('total_amount').eq('id', bookingId).maybeSingle()
  if (!booking) throw new LedgerError('booking_not_found')
  const total = toKobo(Math.round(Number(booking.total_amount) * 100))
  const platformFeeKobo = calculatePlatformFee(total)
  await call('settle_escrow', { p_booking_id: bookingId, p_outcome: 'RELEASED', p_fee_kobo: platformFeeKobo })
  return { platformFeeKobo, providerShareKobo: calculateProviderShare(total) }
}

export async function refundEscrow(bookingId: string, reason: string): Promise<{ success: boolean }> {
  await call('settle_escrow', { p_booking_id: bookingId, p_outcome: 'REFUNDED', p_reason: reason })
  return { success: true }
}

export async function debitPayout(params: {
  profileId: string
  amountKobo: number
  reference: string
  description: string
  metadata: Record<string, unknown>
}) {
  return call<{ id: string }>('apply_wallet_entry', {
    p_profile_id: params.profileId,
    p_entry_type: 'PAYOUT',
    p_balance_delta: -params.amountKobo / 100,
    p_hold_delta: 0,
    p_reference_type: 'payout',
    p_reference_id: params.reference,
    p_description: params.description,
    p_metadata: params.metadata,
  })
}

/** Give a payout back after a failed transfer. Safe to call twice. */
export async function reversePayout(reference: string): Promise<boolean> {
  return call<boolean>('reverse_payout', { p_reference: reference })
}
