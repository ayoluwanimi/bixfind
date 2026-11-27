import type { NextRequest } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { findInlineImage, inlineImageMime } from '@/lib/site-assets'

interface RouteParams {
  params: Promise<{ slug: string; hash: string }>
}

/**
 * Serves an image that a provider uploaded into their website content and that
 * is stored as a base64 data URL inside the mini_websites row. The URL is
 * content addressed, so the response can be cached forever.
 */
export async function GET(_request: NextRequest, { params }: RouteParams) {
  const { slug, hash } = await params

  if (!/^[a-f0-9]{24}$/.test(hash)) {
    return new Response('Not found', { status: 404 })
  }

  try {
    const admin = createAdminClient()
    const { data } = await admin
      .from('mini_websites')
      .select('*')
      .eq('slug', slug)
      .limit(1)
      .single()

    if (!data) return new Response('Not found', { status: 404 })

    const dataUrl = findInlineImage(data, hash)
    if (!dataUrl) return new Response('Not found', { status: 404 })

    const bytes = Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64')

    return new Response(new Uint8Array(bytes), {
      headers: {
        'Content-Type': inlineImageMime(dataUrl),
        'Content-Length': String(bytes.length),
        'Cache-Control': 'public, max-age=31536000, immutable',
      },
    })
  } catch {
    return new Response('Not found', { status: 404 })
  }
}
