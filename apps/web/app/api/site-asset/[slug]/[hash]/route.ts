import type { NextRequest } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { readStoredImage } from '@/lib/site-assets'

interface RouteParams {
  params: Promise<{ slug: string; hash: string }>
}

const notFound = () => new Response('Not found', { status: 404 })

/**
 * Serves a provider photo that is stored as a base64 data URL inside their
 * website row. The URL is content addressed, so the response is cached
 * forever and a changed photo always gets a new URL.
 *
 * The columns below are exactly the ones the public page turns into asset
 * URLs: keep the two in step or a page can reference an image this route
 * cannot find.
 */
export async function GET(_request: NextRequest, { params }: RouteParams) {
  const { slug, hash } = await params

  if (!/^[a-f0-9]{24}$/.test(hash)) return notFound()

  try {
    const admin = createAdminClient()
    const { data } = await admin
      .from('mini_websites')
      .select('logo_url, banner_url, blocks, providers(logo_url)')
      .eq('slug', slug)
      .limit(1)
      .single()

    const image = data ? readStoredImage(data, hash) : null
    if (!image) return notFound()

    return new Response(image.body, {
      headers: {
        'Content-Type': image.mime,
        'Content-Length': String(image.body.size),
        'Cache-Control': 'public, max-age=31536000, immutable',
      },
    })
  } catch {
    return notFound()
  }
}
