import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { containsInlineImage, persistInlineImages } from '@/lib/site-image-storage'
import { NextResponse } from 'next/server'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * One-off migration for websites that still hold base64 photos in their row.
 * Runs where the service role key already exists, so it can be triggered from
 * a browser or curl without that key being present locally. The caller must be
 * signed in with the role "admin"; no role is refused.
 *
 * GET  /api/admin/migrate-site-assets          report only, changes nothing
 * POST /api/admin/migrate-site-assets          rewrite every matching row
 * POST /api/admin/migrate-site-assets?slug=x   rewrite one row
 *     add {"dryRun": true} to see what POST would do
 */

const COLUMNS = 'id, slug, user_id, provider_id, blocks, logo_url, banner_url'

async function getAdmin() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) {
    return { error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) } as const
  }
  const meta = user.user_metadata || {}
  const role = meta.user_type || meta.role || ''
  // Same rule as the rest of /api/admin: the role must be exactly "admin".
  // A signed-in account with no role gets nothing, because this route rewrites
  // rows with the service-role key.
  if (role !== 'admin') {
    return { error: NextResponse.json({ error: 'Forbidden' }, { status: 403 }) } as const
  }
  return { admin: createAdminClient() } as const
}

function ownerOf(row: Record<string, any>): string {
  return row.user_id || row.provider_id || 'unknown'
}

function inlineCount(value: unknown): number {
  if (typeof value === 'string') {
    const matches = value.match(/data:image\/[a-z0-9.+-]+(?:;charset=[a-z0-9-]+)?;base64,/gi)
    return matches ? matches.length : 0
  }
  return 0
}

export async function GET(request: Request) {
  const auth = await getAdmin()
  if (auth.error) return auth.error

  const slug = new URL(request.url).searchParams.get('slug')
  let query = auth.admin.from('mini_websites').select(COLUMNS).limit(500)
  if (slug) query = query.eq('slug', slug)

  const { data, error } = await query
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  const rows = (data || [])
    .map((row: Record<string, any>) => ({
      slug: row.slug,
      inlineImages:
        inlineCount(row.logo_url) +
        inlineCount(row.banner_url) +
        inlineCount(typeof row.blocks === 'string' ? row.blocks : JSON.stringify(row.blocks ?? '')),
      needsMigration: containsInlineImage([row.blocks, row.logo_url, row.banner_url]),
    }))
    .filter((row) => row.needsMigration)

  return NextResponse.json({ pending: rows.length, rows })
}

export async function POST(request: Request) {
  const auth = await getAdmin()
  if (auth.error) return auth.error

  const url = new URL(request.url)
  const slug = url.searchParams.get('slug')
  let dryRun = url.searchParams.get('dryRun') === 'true'
  try {
    const body = await request.json()
    if (body && typeof body.dryRun === 'boolean') dryRun = body.dryRun
  } catch {
    // no body is fine
  }

  let query = auth.admin.from('mini_websites').select(COLUMNS).limit(500)
  if (slug) query = query.eq('slug', slug)

  const { data, error } = await query
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  const candidates = (data || []).filter((row: Record<string, any>) =>
    containsInlineImage([row.blocks, row.logo_url, row.banner_url])
  )

  const results: Array<Record<string, any>> = []

  for (const row of candidates) {
    const entry: Record<string, any> = { slug: row.slug, id: row.id, dryRun }

    try {
      let blocks: unknown = row.blocks
      if (typeof blocks === 'string') {
        try {
          blocks = JSON.parse(blocks)
        } catch {
          // Leave an unparseable row exactly as it is.
          results.push({ ...entry, skipped: 'blocks are not JSON' })
          continue
        }
      }

      const persisted = await persistInlineImages(
        auth.admin,
        { blocks, logoUrl: row.logo_url ?? null, bannerUrl: row.banner_url ?? null },
        ownerOf(row)
      )

      entry.uploaded = persisted.uploaded
      entry.failed = persisted.failed

      const next: Record<string, any> = {}
      if (typeof row.blocks === 'string') next.blocks = JSON.stringify(persisted.value.blocks)
      if (row.logo_url && persisted.value.logoUrl !== row.logo_url) next.logo_url = persisted.value.logoUrl
      if (row.banner_url && persisted.value.bannerUrl !== row.banner_url) next.banner_url = persisted.value.bannerUrl

      if (dryRun) {
        entry.wouldUpdate = Object.keys(next)
        results.push(entry)
        continue
      }
      if (!Object.keys(next).length) {
        results.push({ ...entry, changed: false })
        continue
      }

      const { error: updateError } = await auth.admin
        .from('mini_websites')
        .update(next)
        .eq('id', row.id)

      entry.changed = !updateError
      if (updateError) entry.error = updateError.message
      results.push(entry)
    } catch (err) {
      results.push({ ...entry, error: err instanceof Error ? err.message : String(err) })
    }
  }

  const migrated = results.filter((r) => r.changed).length
  const stillInline = results.filter((r) => (r.failed ?? 0) > 0 || r.error).length

  return NextResponse.json({
    slug: slug || 'all',
    dryRun,
    scanned: (data || []).length,
    candidates: candidates.length,
    migrated,
    withFailures: stillInline,
    results,
  })
}
