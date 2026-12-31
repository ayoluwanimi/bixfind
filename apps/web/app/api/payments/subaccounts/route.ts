import { NextResponse } from "next/server"
import { requireUser, serverError, takeRateLimit, tooManyRequests } from "@/lib/api-guard"
import { createSubaccount, verifyAccountNumber, getBanks } from "@bixfind/core"
import { db } from "@/lib/db/supabase-db"

export const runtime = "nodejs"

export async function POST(request: Request) {
  const { user, denied } = await requireUser()
  if (denied) return denied
  if (!takeRateLimit(`subaccount:${user.id}`, 5, 10 * 60_000)) return tooManyRequests()
  try {

    const { data: provider } = await db.from("providers").select("*").eq("id", user.id).single()
    if (!provider) {
      return NextResponse.json({ error: "Provider not found" }, { status: 404 })
    }

    const body = await request.json()
    const { bankCode, accountNumber, businessName } = body

    if (!/^[0-9A-Za-z]{3,10}$/.test(String(bankCode)) || !/^\d{10}$/.test(String(accountNumber))) {
      return NextResponse.json({ error: "Enter a valid bank and 10-digit account number" }, { status: 400 })
    }

    const verified = await verifyAccountNumber({ accountNumber, bankCode })

    const subaccount = await createSubaccount({
      businessName: businessName ?? provider.business_name,
      settlementBank: bankCode,
      accountNumber,
      percentageCharge: Number(provider.commission_rate),
    })

    const metadata = (provider.metadata as Record<string, any>) || {}
    metadata.paystackSubaccountCode = subaccount.data.subaccount_code
    metadata.bankAccount = { bankCode, accountNumber, accountName: verified.account_name }

    await db.from("providers").update({ metadata, updated_at: new Date().toISOString() }).eq("id", user.id)

    return NextResponse.json({
      subaccountCode: subaccount.data.subaccount_code,
      accountName: verified.account_name,
    })
  } catch (error) {
    return serverError("POST /api/payments/subaccounts", error, "Could not save this bank account")
  }
}

export async function GET() {
  try {
    const { denied } = await requireUser()
    if (denied) return denied
    const banks = await getBanks()
    return NextResponse.json({ banks })
  } catch (error) {
    console.error("GET /api/payments/subaccounts error:", error)
    return NextResponse.json(
      { error: "Failed to fetch banks" },
      { status: 500 },
    )
  }
}
