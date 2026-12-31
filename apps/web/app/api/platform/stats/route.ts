import { NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'

export const runtime = 'nodejs'
// Same four numbers for everyone, so work them out at most every five minutes.
export const revalidate = 300

export async function GET() {
  try {
    const admin = createAdminClient()
    const [users, providers, services, reviews] = await Promise.all([
      admin.from('profiles').select('id', { count: 'exact', head: true }),
      admin.from('providers').select('id', { count: 'exact', head: true }),
      admin.from('services').select('category').not('category', 'is', null).neq('category', '').limit(1000),
      admin.from('reviews').select('rating').not('rating', 'is', null).limit(1000),
    ])

    const ratings = (reviews.data || []).map((r: any) => Number(r.rating) || 0)
    const average = ratings.length ? ratings.reduce((a, b) => a + b, 0) / ratings.length : 0

    return NextResponse.json({
      users: users.count || 0,
      providers: providers.count || 0,
      categories: new Set((services.data || []).map((s: any) => s.category)).size,
      // No reviews means no rating. It used to answer 4.9.
      rating: average.toFixed(1),
    })
  } catch (error) {
    console.error('platform stats:', error)
    return NextResponse.json({ users: 0, providers: 0, categories: 0, rating: '0.0' })
  }
}
