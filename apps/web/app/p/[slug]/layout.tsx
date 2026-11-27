import { cache } from 'react'
import { getProviderTheme, ProviderThemeProvider } from '@bixfind/core'
import { createAdminClient } from '@/lib/supabase/admin'
import { rewriteInlineImages } from '@/lib/site-assets'

/**
 * Only the fields the theme needs. The previous version fetched the entire
 * website row over HTTP and handed it to a client provider, which put the
 * stored base64 images into the browser payload on every page view.
 */
const getThemeData = cache(async (slug: string) => {
  try {
    const admin = createAdminClient()
    const { data } = await admin
      .from('mini_websites')
      .select('slug, template_id, font_pair_id, density, palette_id, custom_colors')
      .eq('slug', slug)
      .eq('is_published', true)
      .limit(1)
      .single()

    return data ? rewriteInlineImages(data, slug) : null
  } catch {
    return null
  }
})

export default async function PublicProfileLayout({
  children,
  params,
}: {
  children: React.ReactNode
  params: Promise<{ slug: string }>
}) {
  const { slug } = await params
  const website = await getThemeData(slug)
  const theme = getProviderTheme(website)

  return (
    <ProviderThemeProvider website={website}>
      <div
        style={{
          '--palette-primary': theme.palette[0],
          '--palette-background': theme.palette[1],
          '--palette-accent': theme.palette[2],
          '--font-body': theme.fontFamily,
          '--font-heading': theme.headingFontFamily,
          fontFamily: theme.fontFamily,
        } as React.CSSProperties}
      >
        {children}
      </div>
    </ProviderThemeProvider>
  )
}
