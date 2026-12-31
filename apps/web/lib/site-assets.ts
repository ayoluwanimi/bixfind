import { createHash } from 'node:crypto'

const INLINE_IMAGE = /^data:(image\/[a-z0-9.+-]+);base64,/i

function hashOf(dataUrl: string): string {
  return createHash('sha256').update(dataUrl).digest('hex').slice(0, 24)
}

/**
 * Provider websites store uploaded photos as base64 data URLs inside the
 * mini_websites row. Rendering them inline sent the same bytes up to seven
 * times per page, so each one is served from /api/site-asset and cached
 * forever. Ordinary URLs (Supabase Storage, a CDN) pass through untouched.
 */
export function inlineImageUrl(value: unknown, slug: string): string {
  if (typeof value !== 'string') return ''
  if (!INLINE_IMAGE.test(value)) return value
  return `/api/site-asset/${encodeURIComponent(slug)}/${hashOf(value)}`
}

/** Deep copy of a row or block list with every inline image replaced by its URL. */
export function inlineImageUrls<T>(value: T, slug: string): T {
  if (typeof value === 'string') return inlineImageUrl(value, slug) as unknown as T
  if (Array.isArray(value)) return value.map((item) => inlineImageUrls(item, slug)) as unknown as T
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      out[key] = inlineImageUrls(item, slug)
    }
    return out as T
  }
  return value
}

/**
 * The stored image behind a content hash, for the asset route.
 * blocks is written as JSON text by the publisher, so JSON strings are
 * searched as well as objects.
 */
export function readStoredImage(row: unknown, hash: string): StoredImage | null {
  const dataUrl = locate(row, hash)
  return dataUrl ? toImage(dataUrl) : null
}

/**
 * The row's own picture, whatever its hash. Used when a page asks for an image
 * that has since been replaced, so a stale page shows the provider's current
 * photo instead of an empty hero.
 */
export function firstStoredImage(row: unknown): StoredImage | null {
  const dataUrl = locate(row)
  return dataUrl ? toImage(dataUrl) : null
}

interface StoredImage {
  body: Blob
  mime: string
}

function toImage(dataUrl: string): StoredImage {
  const mime = dataUrl.match(INLINE_IMAGE)?.[1].toLowerCase() ?? 'application/octet-stream'
  const bytes = Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64')
  return { body: new Blob([bytes], { type: mime }), mime }
}

function locate(value: unknown, hash?: string): string | null {
  if (typeof value === 'string') {
    if (INLINE_IMAGE.test(value)) return hash ? (hashOf(value) === hash ? value : null) : value
    const text = value.trim()
    if (text[0] === '[' || text[0] === '{') {
      try {
        return locate(JSON.parse(text), hash)
      } catch {
        return null
      }
    }
    return null
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      const hit = locate(item, hash)
      if (hit) return hit
    }
    return null
  }
  if (value && typeof value === 'object') {
    for (const item of Object.values(value as Record<string, unknown>)) {
      const hit = locate(item, hash)
      if (hit) return hit
    }
  }
  return null
}
