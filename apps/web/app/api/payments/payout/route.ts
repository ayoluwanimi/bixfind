import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createTransferRecipient, initiateTransfer, toKobo } from '@bixfind/core'
import { requireUser, takeRateLimit, tooManyRequests } from '@/lib/api-guard'
import { createClient } from '@/lib/supabase/server'
import { debitPayout, ledgerResponse, reversePayout } from '@/lib/payments/ledger'

export const runtime = 'nodejs'

const payoutSchema = z.object({
  amount: z.number().int().min(10_000, 'The smallest payout is ₦100').max(1_000_000_000),
  bankCode: z.string().regex(/^[0-9A-Za-z]{3,10}$/, 'Choose a valid bank'),
  accountNumber: z.string().regex(/^\d{10}$/, 'Enter a 10-digit account number'),
  accountName: z.string().trim().min(2).max(120),
  mfaCode: z.string().regex(/^\d{6}$/, 'Enter the 6-digit code from your authenticator app'),
})

export async function POST(request: Request) {
  const { user, denied } = await requireUser()
  if (denied) return denied
  // Also stops anyone guessing the six-digit code.
  if (!takeRateLimit(`payout:${user.id}`, 5, 10 * 60_000)) return tooManyRequests()

  if (!process.env.PAYSTACK_SECRET_KEY) {
    return NextResponse.json({ error: 'Payouts are not switched on yet' }, { status: 503 })
  }

  try {
    const parsed = payoutSchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message || 'Check the payout details' }, { status: 400 })
    }
    const { amount, bankCode, accountNumber, accountName, mfaCode } = parsed.data

    const supabase = await createClient()
    const { data: factors } = await supabase.auth.mfa.listFactors()
    const factor = factors?.totp.find((f) => f.status === 'verified')
    if (!factor) {
      return NextResponse.json(
        { error: 'Set up an authenticator app on your account before requesting a payout' },
        { status: 403 },
      )
    }
    const { error: mfaError } = await supabase.auth.mfa.challengeAndVerify({ factorId: factor.id, code: mfaCode })
    if (mfaError) return NextResponse.json({ error: 'That code is not right. Try the latest one.' }, { status: 403 })

    const recipient = await createTransferRecipient({ type: 'nuban', name: accountName, accountNumber, bankCode })

    // Take the money out of the wallet first. If the balance is short this
    // throws and nothing has been sent.
    const reference = `PO_${crypto.randomUUID()}`
    const last4 = accountNumber.slice(-4)
    const entry = await debitPayout({
      profileId: user.id,
      amountKobo: amount,
      reference,
      description: `Payout to ${accountName} (account ending ${last4})`,
      metadata: { bankCode, accountLast4: last4, accountName, recipientCode: recipient.recipient_code },
    })

    let transferCode: string
    try {
      const transfer = await initiateTransfer({
        amount: toKobo(amount),
        reference,
        reason: 'Provider payout',
        recipientCode: recipient.recipient_code,
      })
      transferCode = transfer.data.transfer_code
    } catch (error) {
      // Paystack answered "no": nothing left, so give it back. If it never
      // answered, the money may be on its way, so wait for the webhook.
      if (error instanceof TypeError || (error as Error)?.name === 'SyntaxError') {
        console.error(`payout ${reference} has an unknown outcome, waiting for the webhook:`, error)
        return NextResponse.json({ id: entry.id, reference, amount, status: 'processing' })
      }
      await reversePayout(reference)
      throw error
    }

    return NextResponse.json({ id: entry.id, reference, amount, status: 'processing', transferCode })
  } catch (error) {
    return ledgerResponse('POST /api/payments/payout', error, 'Payout failed. Check your balance before trying again.')
  }
}
