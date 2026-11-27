import { createHash } from 'node:crypto'

const INLINE_IMAGE = /^data:(image\/[a-z0-9.+-]+);base64,/i

export function isInlineImage(value: unknown): boolean {
  return typeof value === 'string' && INLINE_IMAGE.test(value)
}

export function inlineImageHash(value: string): string {
  return createHash('sha256').update(value).digest('hex').slice(0, 24)
}

export function inlineImageMime(value: string): string {
  const match = value.match(INLINE_IMAGE)
  return match ? match[1].toLowerCase() : 'application/octet-stream'
}

/**
 * Inline base64 images are stored in the database and used to be rendered
 * straight into the HTML, which duplicated the same payload several times on
 * one page (metadata, hero background and the client payload). They are now
 * served from a cacheable route instead.
 */
export function siteAssetUrl(value: string | null | undefined, slug: string): string {
  if (!value) return ''
  const raw = String(value)
  if (!isInlineImage(raw)) return raw
  return `/api/site-asset/${encodeURIComponent(slug)}/${inlineImageHash(raw)}`
}

/** Deep copy of a website row or block list with inline images replaced by URLs. */
export function rewriteInlineImages<T>(value: T, slug: string): T {
  if (typeof value === 'string') {
    return (isInlineImage(value) ? siteAssetUrl(value, slug) : value) as unknown as T
  }
  if (Array.isArray(value)) {
    return value.map((item) => rewriteInlineImages(item, slug)) as unknown as T
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      out[key] = rewriteInlineImages(item, slug)
    }
    return out as T
  }
  return value
}

/** Find the stored inline image whose content hash matches, for the asset route. */
export function findInlineImage(row: unknown, hash: string): string | null {
  let found: string | null = null

  const walk = (value: unknown) => {
    if (found || value == null) return
    if (typeof value === 'string') {
      if (isInlineImage(value)) {
        if (inlineImageHash(value) === hash) found = value
        return
      }
      // blocks, services, custom_colors and draft_blocks are stored as JSON
      // text, so the image is inside a string rather than an object.
      const trimmed = value.trim()
      if (trimmed.length > 1 && (trimmed[0] === '[' || trimmed[0] === '{')) {
        try {
          walk(JSON.parse(trimmed))
        } catch {
          // not JSON, nothing to descend into
        }
      }
      return
    }
    if (Array.isArray(value)) {
      for (const item of value) walk(item)
      return
    }
    if (typeof value === 'object') {
      for (const item of Object.values(value as Record<string, unknown>)) walk(item)
    }
  }

  walk(row)
  return found
}
