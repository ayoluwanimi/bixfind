import { db } from '@/lib/db/supabase-db'
import type { EntryType, Kobo, WalletEntry } from '@bixfind/core'

// Reads only. Anything that changes a balance goes through ./ledger.

const kobo = (naira: unknown) => Math.round(Number(naira) * 100) as Kobo

export function toWalletEntry(row: Record<string, any>): WalletEntry {
  return {
    id: row.id,
    walletId: row.wallet_id,
    profileId: row.profile_id,
    entryType: row.entry_type as EntryType,
    amount: kobo(row.amount),
    balanceBefore: kobo(row.balance_before),
    balanceAfter: kobo(row.balance_after),
    referenceType: row.reference_type ?? undefined,
    referenceId: row.reference_id ?? undefined,
    description: row.description ?? undefined,
    metadata: row.metadata ?? undefined,
    createdAt: row.created_at,
  }
}

export async function getWalletEntries(params: {
  profileId: string
  limit: number
  cursor?: string
}): Promise<{ entries: WalletEntry[]; nextCursor?: string }> {
  const { profileId, limit, cursor } = params

  let query = db
    .from('wallet_entries')
    .select('*')
    .eq('profile_id', profileId)
    .order('created_at', { ascending: false })
    .limit(limit + 1)

  if (cursor) {
    const { data: from } = await db
      .from('wallet_entries')
      .select('created_at')
      .eq('id', cursor)
      .eq('profile_id', profileId)
      .maybeSingle()
    if (from) query = query.lt('created_at', from.created_at)
  }

  const { data, error } = await query
  if (error) throw error
  const page = (data ?? []).slice(0, limit)
  return {
    entries: page.map(toWalletEntry),
    nextCursor: (data ?? []).length > limit ? page[page.length - 1].id : undefined,
  }
}

export async function ensureWallet(profileId: string) {
  const find = () => db.from('wallets').select('*').eq('profile_id', profileId).maybeSingle()
  const { data: existing } = await find()
  if (existing) return existing

  const { data, error } = await db.from('wallets').insert({ profile_id: profileId }).select().single()
  if (!error) return data
  // Another request may have created it a moment ago.
  const { data: other } = await find()
  if (other) return other
  throw new Error(`Failed to create wallet: ${error.message}`)
}
