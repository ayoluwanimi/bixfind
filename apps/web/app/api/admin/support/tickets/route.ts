import { NextResponse } from 'next/server'
import { requireAdmin, serverError } from '@/lib/api-guard'
import { getAllTickets } from '@/lib/support-store'

export async function GET() {
  const { denied } = await requireAdmin()
  if (denied) return denied
  try {
    return NextResponse.json({ success: true, tickets: getAllTickets() })
  } catch (error) {
    return serverError('admin tickets read', error, 'Failed to fetch tickets')
  }
}
