import { serverError, UUID_RE } from '@/lib/api-guard'
import { createAdminClient } from '@/lib/supabase/admin'
import { createClient } from '@/lib/supabase/server'
import { NextResponse } from 'next/server'

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const providerId = searchParams.get('provider_id')
  const slug = searchParams.get('slug')

  if (!providerId && !slug) {
    return NextResponse.json({ error: 'provider_id or slug required' }, { status: 400 })
  }

  try {
    // Resolve a site address to its owner. An unknown one has no products; it
    // must not fall through to everybody's.
    let ownerId = providerId || ''
    if (!ownerId && slug) {
      if (UUID_RE.test(slug)) {
        ownerId = slug
      } else {
        const { data: site } = await createAdminClient()
          .from('mini_websites')
          .select('*')
          .eq('slug', slug.toLowerCase().trim())
          .eq('is_published', true)
          .maybeSingle()
        ownerId = site?.provider_id || site?.user_id || ''
      }
    }
    if (!UUID_RE.test(ownerId)) return NextResponse.json({ data: [] })

    const query = createAdminClient()
      .from('products')
      .select('*')
      .eq('is_active', true)
      .eq('provider_id', ownerId)

    const { data, error } = await query.order('created_at', { ascending: false })

    if (error) return serverError('products', error, 'Could not complete this request')

    // What the provider paid for stock, and private notes, stay private.
    const normalized = (data || []).map(({ metadata: _m, cost_price: _c, ...p }: Record<string, unknown>) => ({
      ...p,
      image: p.image || p.image_url || '',
    }))

    return NextResponse.json({ data: normalized })
  } catch (err) {
    return serverError('products', err, 'Could not complete this request')
  }
}

export async function POST(request: Request) {
  try {
    const supabase = await createClient()
    const body = await request.json()

    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const { data, error } = await supabase.from('products').insert({
      provider_id: user.id,
      name: body.name,
      description: body.description || '',
      price: body.price,
      stock: body.stock || 0,
      image: body.image || '',
    }).select().single()

    if (error) return serverError('products', error, 'Could not complete this request')
    return NextResponse.json({ data })
  } catch (err) {
    return serverError('products', err, 'Could not complete this request')
  }
}

export async function PUT(request: Request) {
  try {
    const supabase = await createClient()
    const body = await request.json()

    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const { data, error } = await supabase.from('products').update({
      name: body.name,
      description: body.description || '',
      price: body.price,
      stock: body.stock || 0,
      image: body.image || '',
    }).eq('id', body.id).eq('provider_id', user.id).select().single()

    if (error) return serverError('products', error, 'Could not complete this request')
    return NextResponse.json({ data })
  } catch (err) {
    return serverError('products', err, 'Could not complete this request')
  }
}

export async function DELETE(request: Request) {
  const { searchParams } = new URL(request.url)
  const id = searchParams.get('id')

  try {
    const supabase = await createClient()

    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const { error } = await supabase.from('products').delete().eq('id', id).eq('provider_id', user.id)

    if (error) return serverError('products', error, 'Could not complete this request')
    return NextResponse.json({ success: true })
  } catch (err) {
    return serverError('products', err, 'Could not complete this request')
  }
}
