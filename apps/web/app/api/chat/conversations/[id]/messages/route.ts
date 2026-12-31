import { NextResponse } from "next/server"
import { takeRateLimit, tooManyRequests } from "@/lib/api-guard"
import { createClient } from "@/lib/supabase/server"
import { notify } from "@/lib/notifications-server"

export const runtime = "nodejs"

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params
    const supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError || !user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const { data: conv } = await supabase
      .from("conversations")
      .select("customer_id, provider_id")
      .eq("id", id)
      .single()

    if (!conv || (conv.customer_id !== user.id && conv.provider_id !== user.id)) {
      return NextResponse.json({ error: "Not found or access denied" }, { status: 404 })
    }

    const { data, error } = await supabase
      .from("messages")
      .select("*")
      .eq("conversation_id", id)
      .order("created_at", { ascending: false })
      .limit(500)

    if (error) throw error

    return NextResponse.json((data ?? []).reverse())
  } catch (error) {
    console.error("GET /api/chat/messages error:", error)
    return NextResponse.json({ error: "Failed to fetch messages" }, { status: 500 })
  }
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params
    const supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError || !user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const { data: conv } = await supabase
      .from("conversations")
      .select("customer_id, provider_id")
      .eq("id", id)
      .single()

    if (!conv || (conv.customer_id !== user.id && conv.provider_id !== user.id)) {
      return NextResponse.json({ error: "Not found or access denied" }, { status: 404 })
    }

    const body = await request.json()
    const messageBody = typeof body?.body === "string" ? body.body.trim() : ""
    const attachments: string[] = Array.isArray(body?.attachments) ? body.attachments : []

    if (!messageBody && attachments.length === 0) {
      return NextResponse.json({ error: "Message body or attachments required" }, { status: 400 })
    }
    if (messageBody.length > 4000) {
      return NextResponse.json({ error: "Messages can be up to 4,000 characters" }, { status: 400 })
    }
    if (attachments.length > 10 || attachments.some((url) => typeof url !== "string" || !/^https:\/\//.test(url) || url.length > 2048)) {
      return NextResponse.json({ error: "Those attachments cannot be sent" }, { status: 400 })
    }
    if (!takeRateLimit(`message:${user.id}`, 60, 60_000)) return tooManyRequests()

    const { data, error } = await supabase
      .from("messages")
      .insert({
        conversation_id: id,
        sender_id: user.id,
        body: messageBody,
        media_urls: attachments,
      })
      .select()
      .single()

    if (error) throw error

    const recipientId = conv.customer_id === user.id ? conv.provider_id : conv.customer_id
    await notify(recipientId, "MESSAGE", {
      title: "New Message",
      body: messageBody.substring(0, 200) || "Sent an attachment",
      metadata: { conversation_id: id, message_id: data.id },
    })

    return NextResponse.json(data, { status: 201 })
  } catch (error) {
    console.error("POST /api/chat/messages error:", error)
    return NextResponse.json({ error: "Failed to send message" }, { status: 500 })
  }
}
