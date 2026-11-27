import { cache } from 'react'
import { createAdminClient } from '@/lib/supabase/admin'

const SITE_SELECT =
  '*, providers(business_name, business_phone, business_email, logo_url, address, city, state, description)'

/**
 * The published row for a slug, read once per request. The layout needs six of
 * these columns for the theme and the page needs the rest, so without this they
 * each ran their own query against the same row on every view.
 */
export const getPublishedSite = cache(async (slug: string): Promise<Record<string, any> | null> => {
  try {
    const admin = createAdminClient()
    const { data, error } = await admin
      .from('mini_websites')
      .select(SITE_SELECT)
      .eq('slug', slug)
      .eq('is_published', true)
      .limit(1)
      .single()

    return error ? null : data
  } catch {
    return null
  }
})

/** The columns the theme provider is allowed to receive. */
export function themeFields(site: Record<string, any>) {
  return {
    slug: site.slug,
    template_id: site.template_id,
    font_pair_id: site.font_pair_id,
    density: site.density,
    palette_id: site.palette_id,
    custom_colors: site.custom_colors,
  }
}
