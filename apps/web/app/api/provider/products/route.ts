import { NextResponse } from "next/server"
import { serverError } from "@/lib/api-guard"
import { createClient } from "@/lib/supabase/server"
import { db } from "@/lib/db/supabase-db"

export const runtime = "nodejs"

export async function GET() {
  try {
    const supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError || !user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

    const { data, error } = await db
      .from("products")
      .select("*")
      .eq("provider_id", user.id)
      .order("created_at", { ascending: false })

    if (error) return serverError('provider products', error, 'Could not save your changes')

    const products = (data || []).map((p: any) => ({
      id: p.id,
      name: p.name,
      description: p.description || "",
      price: Number(p.price) || 0,
      stock: p.stock || 0,
      image: p.image_url || "",
    }))

    return NextResponse.json({ products })
  } catch (error) {
    console.error("GET /api/provider/products error:", error)
    return NextResponse.json({ error: "Failed to fetch products" }, { status: 500 })
  }
}

export async function POST(request: Request) {
  try {
    const supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError || !user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

    const body = await request.json()
    const price = Number(body.price) || 0
    if (typeof body.name !== "string" || !body.name.trim() || price < 0 || price > 1_000_000_000) {
      return NextResponse.json({ error: "Enter a name and a valid price" }, { status: 400 })
    }
    const { data, error } = await db
      .from("products")
      .insert({
        name: body.name.trim().slice(0, 200),
        description: String(body.description || "").slice(0, 5000),
        price,
        stock: Math.max(0, Math.floor(Number(body.stock) || 0)),
        image_url: String(body.image || "").slice(0, 2048),
        provider_id: user.id,
        is_active: true,
      })
      .select()
      .single()

    if (error) return serverError('provider products', error, 'Could not save your changes')
    return NextResponse.json({ data })
  } catch (error) {
    console.error("POST /api/provider/products error:", error)
    return NextResponse.json({ error: "Failed to create product" }, { status: 500 })
  }
}

export async function PUT(request: Request) {
  try {
    const supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError || !user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

    const body = await request.json()
    const price = Number(body.price) || 0
    if (typeof body.name !== "string" || !body.name.trim() || price < 0 || price > 1_000_000_000) {
      return NextResponse.json({ error: "Enter a name and a valid price" }, { status: 400 })
    }
    const { data, error } = await db
      .from("products")
      .update({
        name: body.name.trim().slice(0, 200),
        description: String(body.description || "").slice(0, 5000),
        price,
        stock: Math.max(0, Math.floor(Number(body.stock) || 0)),
        image_url: String(body.image || "").slice(0, 2048),
        updated_at: new Date().toISOString(),
      })
      .eq("id", body.id)
      .eq("provider_id", user.id)
      .select()
      .single()

    if (error) return serverError('provider products', error, 'Could not save your changes')
    return NextResponse.json({ data })
  } catch (error) {
    console.error("PUT /api/provider/products error:", error)
    return NextResponse.json({ error: "Failed to update product" }, { status: 500 })
  }
}

export async function DELETE(request: Request) {
  try {
    const supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError || !user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

    const { searchParams } = new URL(request.url)
    const id = searchParams.get("id")
    if (!id) return NextResponse.json({ error: "id required" }, { status: 400 })

    const { error } = await db
      .from("products")
      .delete()
      .eq("id", id)
      .eq("provider_id", user.id)

    if (error) return serverError('provider products', error, 'Could not save your changes')
    return NextResponse.json({ success: true })
  } catch (error) {
    console.error("DELETE /api/provider/products error:", error)
    return NextResponse.json({ error: "Failed to delete product" }, { status: 500 })
  }
}
