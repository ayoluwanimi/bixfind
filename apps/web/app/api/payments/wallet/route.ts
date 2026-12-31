import { NextResponse } from 'next/server'
import type { Kobo, WalletSummary } from '@bixfind/core'
import { requireUser, serverError } from '@/lib/api-guard'
import { ensureWallet } from '@/lib/payments/wallet-db'

export const runtime = 'nodejs'

export async function GET() {
  const { user, denied } = await requireUser()
  if (denied) return denied
  try {
    const wallet = await ensureWallet(user.id)
    const balance = Math.round(Number(wallet.balance) * 100)
    const pending = Math.round(Number(wallet.balance_hold) * 100)
    const summary: WalletSummary = {
      balance: balance as Kobo,
      pending: pending as Kobo,
      available: (balance - pending) as Kobo,
      currency: wallet.currency,
    }
    return NextResponse.json(summary)
  } catch (error) {
    return serverError('GET /api/payments/wallet', error, 'Failed to fetch wallet')
  }
}
