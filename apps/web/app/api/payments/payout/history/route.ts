import { NextResponse } from 'next/server'
import { EntryType } from '@bixfind/core'
import { requireUser, serverError } from '@/lib/api-guard'
import { db } from '@/lib/db/supabase-db'
import { toWalletEntry } from '@/lib/payments/wallet-db'

export const runtime = 'nodejs'

export async function GET() {
  const { user, denied } = await requireUser()
  if (denied) return denied
  try {
    const { data, error } = await db
      .from('wallet_entries')
      .select('*')
      .eq('profile_id', user.id)
      .eq('entry_type', EntryType.PAYOUT)
      .order('created_at', { ascending: false })
      .limit(50)
    if (error) throw error
    return NextResponse.json({ payouts: (data ?? []).map(toWalletEntry) })
  } catch (error) {
    return serverError('GET /api/payments/payout/history', error, 'Failed to fetch payout history')
  }
}
