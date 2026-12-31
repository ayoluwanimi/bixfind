import { NextResponse } from 'next/server'
import { intParam, requireUser, serverError, UUID_RE } from '@/lib/api-guard'
import { getWalletEntries } from '@/lib/payments/wallet-db'

export const runtime = 'nodejs'

export async function GET(request: Request) {
  const { user, denied } = await requireUser()
  if (denied) return denied
  try {
    const { searchParams } = new URL(request.url)
    const cursor = searchParams.get('cursor') ?? ''
    return NextResponse.json(
      await getWalletEntries({
        profileId: user.id,
        limit: intParam(searchParams.get('limit'), 20, 1, 50),
        cursor: UUID_RE.test(cursor) ? cursor : undefined,
      }),
    )
  } catch (error) {
    return serverError('GET /api/payments/wallet/entries', error, 'Failed to fetch wallet entries')
  }
}
