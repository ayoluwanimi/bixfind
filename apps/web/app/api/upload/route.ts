import { createAdminClient } from '@/lib/supabase/admin'
import { requireUser, serverError, takeRateLimit, tooManyRequests } from '@/lib/api-guard'
import { NextResponse } from 'next/server'

export const runtime = 'nodejs'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let sharpCache: any = null
let sharpChecked = false

async function getSharp() {
  if (sharpChecked) return sharpCache
  sharpChecked = true
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    sharpCache = require('sharp')
  } catch {
    // sharp not installed — compression disabled
  }
  return sharpCache
}

async function tryCompressImage(buffer: Buffer, contentType: string): Promise<{ buffer: Buffer; type: string }> {
  const sharp = await getSharp()
  if (!sharp) return { buffer, type: contentType }

  try {
    const input = sharp(buffer)
    const metadata = await input.metadata()
    const isPng = contentType === 'image/png'

    let pipeline = input
    if (metadata.width && metadata.width > 1200) {
      pipeline = pipeline.resize({ width: 1200, withoutEnlargement: true })
    }
    if (isPng) {
      pipeline = pipeline.png({ quality: 80, compressionLevel: 9 })
      const result = await pipeline.toBuffer()
      return { buffer: result, type: 'image/png' }
    }
    pipeline = pipeline.jpeg({ quality: 82, mozjpeg: true })
    const result = await pipeline.toBuffer()
    return { buffer: result, type: 'image/jpeg' }
  } catch {
    return { buffer, type: contentType }
  }
}

// No SVG: it can carry script, and these files are served publicly.
const FOLDERS = new Set(['logos', 'products', 'portfolio', 'avatars', 'websites', 'services', 'music', 'hotel'])

/** Decide the type from the file's own bytes. The name and declared type are the caller's word. */
function sniffType(b: Buffer): { type: string; ext: string } | null {
  if (b.length < 12) return null
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { type: 'image/jpeg', ext: 'jpg' }
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { type: 'image/png', ext: 'png' }
  const head = b.toString('latin1', 0, 12)
  if (head.startsWith('GIF87a') || head.startsWith('GIF89a')) return { type: 'image/gif', ext: 'gif' }
  if (head.startsWith('RIFF') && head.endsWith('WEBP')) return { type: 'image/webp', ext: 'webp' }
  if (head.startsWith('RIFF') && head.endsWith('AVI ')) return { type: 'video/x-msvideo', ext: 'avi' }
  if (head.slice(4, 8) === 'ftyp') {
    return head.slice(8, 10) === 'qt' ? { type: 'video/quicktime', ext: 'mov' } : { type: 'video/mp4', ext: 'mp4' }
  }
  if (b.readUInt32BE(0) === 0x1a45dfa3) return { type: 'video/webm', ext: 'webm' }
  return null
}

export async function POST(request: Request) {
  const { user, denied } = await requireUser('Sign in to upload files')
  if (denied) return denied
  if (!takeRateLimit(`upload:${user.id}`, 30, 60_000)) return tooManyRequests()

  try {
    // Storage paths always belong to the signed-in user.
    const formData = await request.formData()
    const file = formData.get('file')
    const requested = String(formData.get('folder') || 'logos')
    const folder = FOLDERS.has(requested) ? requested : 'uploads'

    if (!(file instanceof File)) {
      return NextResponse.json({ error: 'No file provided' }, { status: 400 })
    }

    const isVideo = file.type.startsWith('video/')
    const maxSize = isVideo ? 50 * 1024 * 1024 : 10 * 1024 * 1024
    if (file.size > maxSize) {
      return NextResponse.json({ error: `File too large (max ${isVideo ? '50MB' : '10MB'})` }, { status: 400 })
    }

    let buffer = Buffer.from(await file.arrayBuffer())
    const sniffed = sniffType(buffer)
    if (!sniffed || sniffed.type.startsWith('video/') !== isVideo) {
      return NextResponse.json({ error: 'Use a JPG, PNG, GIF, WebP, MP4, WebM or MOV file' }, { status: 400 })
    }

    const admin = createAdminClient()
    let uploadType = sniffed.type
    let ext = sniffed.ext

    if (!isVideo && uploadType !== 'image/gif') {
      const compressed = await tryCompressImage(buffer, uploadType)
      buffer = Buffer.from(compressed.buffer)
      uploadType = compressed.type
      ext = compressed.type.split('/')[1].replace('jpeg', 'jpg')
    }

    const storageFolder = isVideo ? 'videos' : 'images'
    const fileName = `${folder}/${user.id}/${Date.now()}-${crypto.randomUUID().slice(0, 8)}.${ext}`
    const { error } = await admin.storage
      .from(storageFolder)
      .upload(fileName, buffer, { contentType: uploadType, upsert: false })

    if (error) {
      return serverError('upload', error, 'Upload failed. Please try again.')
    }

    const { data: { publicUrl } } = admin.storage.from(storageFolder).getPublicUrl(fileName)
    return NextResponse.json({ url: publicUrl, path: fileName, originalSize: file.size, newSize: buffer.length, type: isVideo ? 'video' : 'image' })
  } catch (err) {
    return serverError('upload', err, 'Upload failed. Please try again.')
  }
}
