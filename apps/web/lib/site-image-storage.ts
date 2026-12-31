import { createHash } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * Provider websites used to store photos as base64 data URLs inside the
 * mini_websites row. New publishes move each picture into the public `images`
 * bucket and store its URL, so nothing large lives in the row and the page
 * loads the image straight from storage.
 *
 * The path is content addressed: the same picture always lands on the same
 * object, so a republish never duplicates bytes and an interrupted run can be
 * repeated safely. Anything that cannot be uploaded is left untouched, which
 * keeps /api/site-asset serving it as a fallback.
 */

const INLINE_IMAGE = /^data:(image\/[a-z0-9.+-]+)(?:;charset=[a-z0-9-]+)?;base64,([A-Za-z0-9+/=\s]+)$/i
const BUCKET = 'images'
const MAX_BYTES = 10 * 1024 * 1024

// No SVG: it can carry script, and this bucket is public.
const EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
}

export interface PersistResult<T> {
  value: T
  uploaded: number
  failed: number
}

/** True when this value holds at least one inline image anywhere inside it. */
export function containsInlineImage(value: unknown): boolean {
  if (typeof value === 'string') {
    if (INLINE_IMAGE.test(value.trim())) return true
    const text = value.trim()
    if (text[0] === '[' || text[0] === '{') {
      try {
        return containsInlineImage(JSON.parse(text))
      } catch {
        return false
      }
    }
    return false
  }
  if (Array.isArray(value)) return value.some(containsInlineImage)
  if (value && typeof value === 'object') {
    return Object.values(value as Record<string, unknown>).some(containsInlineImage)
  }
  return false
}

/**
 * Deep copy of `value` with every inline base64 image replaced by its public
 * storage URL. Keys that already hold a normal URL are returned unchanged.
 */
export async function persistInlineImages<T>(
  admin: SupabaseClient,
  value: T,
  ownerId: string
): Promise<PersistResult<T>> {
  const cache = new Map<string, string>()
  const stats = { uploaded: 0, failed: 0 }

  const walk = async (input: unknown): Promise<unknown> => {
    if (typeof input === 'string') {
      const match = INLINE_IMAGE.exec(input.trim())
      if (!match) return input

      const dataUrl = input.trim()
      const cached = cache.get(dataUrl)
      if (cached) return cached

      const url = await upload(admin, dataUrl, match[1].toLowerCase(), ownerId, stats)
      if (url) cache.set(dataUrl, url)
      return url ?? input
    }
    if (Array.isArray(input)) {
      const out: unknown[] = []
      for (const item of input) out.push(await walk(item))
      return out
    }
    if (input && typeof input === 'object') {
      const out: Record<string, unknown> = {}
      for (const [key, item] of Object.entries(input as Record<string, unknown>)) {
        out[key] = await walk(item)
      }
      return out
    }
    return input
  }

  try {
    const converted = await walk(value)
    return { value: converted as T, ...stats }
  } catch {
    return { value, ...stats }
  }
}

async function upload(
  admin: SupabaseClient,
  dataUrl: string,
  mime: string,
  ownerId: string,
  stats: { uploaded: number; failed: number }
): Promise<string | null> {
  const ext = EXTENSIONS[mime]
  if (!ext) return null

  const bytes = Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1).replace(/\s/g, ''), 'base64')
  if (!bytes.length || bytes.length > MAX_BYTES) return null

  const hash = createHash('sha256').update(dataUrl).digest('hex').slice(0, 24)
  const path = `sites/${ownerId}/${hash}.${ext}`
  const bucket = admin.storage.from(BUCKET)

  const { error } = await bucket.upload(path, bytes, { contentType: mime, upsert: false })
  // "already exists" means an earlier attempt stored exactly these bytes.
  if (error && !/already exists|duplicate/i.test(error.message)) {
    console.warn('Inline image upload failed:', error.message)
    stats.failed++
    return null
  }
  if (!error) stats.uploaded++

  const { data } = bucket.getPublicUrl(path)
  return data?.publicUrl || null
}
