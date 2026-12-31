import type { NextRequest } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { firstStoredImage, readStoredImage } from '@/lib/site-assets'

interface RouteParams {
  params: Promise<{ slug: string; hash: string }>
}

// Shown inline. Anything else a provider stored (an SVG can carry script) still
// works in an <img>, but opening its address downloads it instead of running it
// on this domain.
const INLINE_TYPES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/gif', 'image/webp', 'image/avif'])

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
      .eq('is_published', true)
      .limit(1)
      .single()

    const image = data ? readStoredImage(data, hash) : null
    // A hash can go stale between the page render and this request. Rather than
    // return nothing and leave a site without its picture, serve the row's
    // current image and make sure that answer is never cached.
    const fallback = image || !data ? null : firstStoredImage(data)
    const found = image ?? fallback
    if (!found) return notFound()

    return new Response(found.body, {
      headers: {
        'Content-Type': found.mime,
        'Content-Length': String(found.body.size),
        'X-Content-Type-Options': 'nosniff',
        ...(INLINE_TYPES.has(found.mime) ? {} : { 'Content-Disposition': 'attachment' }),
        'Cache-Control': image ? 'public, max-age=31536000, immutable' : 'no-store',
        ...(image ? {} : { 'X-Image-Fallback': '1' }),
      },
    })
  } catch {
    return notFound()
  }
}
