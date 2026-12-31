import { NextResponse } from "next/server"
import { createClient } from "@/lib/supabase/server"
import { db } from "@/lib/db/supabase-db"

export const runtime = "nodejs"

export async function GET() {
  try {
    const supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError || !user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
    }

    const now = new Date()
    const startOfDay = (daysAgo: number) =>
      new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysAgo).getTime()

    const [today, clients, income, recentBookingRows, recentEntryRows] = await Promise.all([
      db.from("bookings").select("id", { count: "exact", head: true })
        .eq("provider_id", user.id).gte("created_at", new Date(startOfDay(0)).toISOString()),
      db.from("bookings").select("customer_id", { count: "exact" }).eq("provider_id", user.id),
      // A provider has earned the money once escrow releases it.
      db.from("wallet_entries").select("amount, created_at")
        .eq("profile_id", user.id).in("entry_type", ["RELEASE", "CREDIT"])
        .neq("reference_type", "transfer_failed")
        .gte("created_at", new Date(startOfDay(6)).toISOString()),
      db.from("bookings").select("id, status, total_amount, created_at, customer_id")
        .eq("provider_id", user.id).order("created_at", { ascending: false }).limit(5),
      db.from("wallet_entries").select("id, entry_type, amount, description, created_at")
        .eq("profile_id", user.id).order("created_at", { ascending: false }).limit(5),
    ])

    const todayBookings = today.count
    const totalBookings = clients.count
    const uniqueClients = new Set((clients.data ?? []).map((r: any) => r.customer_id))
    const earnedSince = (from: number, to = Infinity) =>
      (income.data ?? []).reduce((sum: number, e: any) => {
        const at = new Date(e.created_at).getTime()
        return at >= from && at < to ? sum + Number(e.amount) : sum
      }, 0)

    const todayRevenue = earnedSince(startOfDay(0))
    const weekRevenue = earnedSince(startOfDay(now.getDay()))
    const weeklyData = [6, 5, 4, 3, 2, 1, 0].map((day) => Math.round(earnedSince(startOfDay(day), startOfDay(day - 1))))
    const recentBookings = recentBookingRows.data
    const recentEntries = recentEntryRows.data

    // Build activity feed
    const activities: Array<{ id: string; type: string; text: string; time: string; at: string }> = []

    for (const booking of (recentBookings ?? []).slice(0, 5)) {
      const timeAgo = getTimeAgo(booking.created_at)
      if (String(booking.status).toUpperCase() === 'COMPLETED') {
        activities.push({ id: `b-${booking.id}`, type: 'booking', text: `Booking completed — ₦${Number(booking.total_amount).toLocaleString()}`, time: timeAgo, at: booking.created_at })
      } else if (String(booking.status).toUpperCase() === 'CANCELLED') {
        activities.push({ id: `b-${booking.id}`, type: 'cancel', text: `Booking cancelled`, time: timeAgo, at: booking.created_at })
      } else {
        activities.push({ id: `b-${booking.id}`, type: 'booking', text: `New booking received — ₦${Number(booking.total_amount).toLocaleString()}`, time: timeAgo, at: booking.created_at })
      }
    }

    for (const entry of (recentEntries ?? []).slice(0, 5)) {
      const timeAgo = getTimeAgo(entry.created_at)
      if (entry.entry_type === 'CREDIT' || entry.entry_type === 'RELEASE') {
        activities.push({ id: `e-${entry.id}`, type: 'payment', text: entry.description || `Payment received — ₦${Math.round(Number(entry.amount)).toLocaleString()}`, time: timeAgo, at: entry.created_at })
      } else if (entry.entry_type === 'PAYOUT') {
        activities.push({ id: `e-${entry.id}`, type: 'payment', text: entry.description || `Payout processed`, time: timeAgo, at: entry.created_at })
      }
    }

    activities.sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime())

    return NextResponse.json({
      stats: {
        bookings: todayBookings ?? 0,
        clients: uniqueClients.size,
        revenue: Math.round(todayRevenue),
        week: Math.round(weekRevenue),
      },
      weeklyData,
      activities: activities.slice(0, 6).map(({ at: _at, ...activity }) => activity),
      totalBookings: totalBookings ?? 0,
    })
  } catch (error) {
    console.error("GET /api/provider/dashboard error:", error)
    return NextResponse.json(
      { error: "Failed to fetch dashboard" },
      { status: 500 },
    )
  }
}

function getTimeAgo(dateStr: string): string {
  const diff = Date.now() - new Date(dateStr).getTime()
  const mins = Math.floor(diff / 60000)
  if (mins < 1) return 'Just now'
  if (mins < 60) return `${mins}m ago`
  const hours = Math.floor(mins / 60)
  if (hours < 24) return `${hours}h ago`
  const days = Math.floor(hours / 24)
  return `${days}d ago`
}
