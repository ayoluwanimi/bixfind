import { NextResponse } from "next/server"
import { createClient } from "@/lib/supabase/server"
import { db } from "@/lib/db/supabase-db"

export async function GET() {
  const supabase = await createClient()
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  if (authError || !user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  const { data: provider } = await db.from("providers").select("metadata").eq("id", user.id).single()
  if (!provider) return NextResponse.json({ data: null })

  const metadata = (provider.metadata ?? {}) as Record<string, any>
  return NextResponse.json({ data: metadata?.paymentSettings || null })
}

export async function PUT(request: Request) {
  const supabase = await createClient()
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  if (authError || !user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

  const body = await request.json().catch(() => null)
  const bankCode = String(body?.bankCode || "").trim()
  const accountNumber = String(body?.accountNumber || "").trim()
  const accountName = String(body?.accountName || "").trim().slice(0, 120)
  const bankName = String(body?.bankName || "").trim().slice(0, 120)
  if ((bankCode && !/^[0-9A-Za-z]{3,10}$/.test(bankCode)) || !/^\d{10}$/.test(accountNumber)) {
    return NextResponse.json({ error: "Enter a valid bank and 10-digit account number" }, { status: 400 })
  }

  const { data: existing } = await db.from("providers").select("metadata").eq("id", user.id).single()

  const paymentSettings = { bankCode, accountNumber, accountName, bankName }

  if (existing) {
    const metadata = ((existing.metadata as Record<string, any>) || {})
    metadata.paymentSettings = paymentSettings
    await db.from("providers").update({ metadata, updated_at: new Date().toISOString() }).eq("id", user.id)
  } else {
    await db.from("providers").insert({ id: user.id, metadata: { paymentSettings } })
  }

  return NextResponse.json({ data: paymentSettings })
}
