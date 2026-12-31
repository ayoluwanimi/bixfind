/**
 * Helpers for putting provider-written content into public pages.
 */

/** JSON for an inline <script>: `</script>` in a value must not close the tag. */
export function jsonForScript(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')
}

const SAFE_SCHEMES = new Set(['http:', 'https:', 'tel:', 'mailto:'])

/**
 * A link a provider typed, or `fallback` when it could run script.
 * Bare domains ("instagram.com/me") are treated as https.
 */
export function safeHref(value: unknown, fallback = '#'): string {
  if (typeof value !== 'string') return fallback
  // Browsers ignore control characters inside a scheme, so drop them first.
  const href = value.replace(/[\u0000-\u0020\u007f]/g, '')
  if (!href) return fallback
  if (href.startsWith('#') || (href.startsWith('/') && !href.startsWith('//') && !href.startsWith('/\\'))) return href
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(href)
  if (scheme && !/^[^:/]+\.[a-z]{2,}:\d+/i.test(href)) {
    return SAFE_SCHEMES.has(`${scheme[1].toLowerCase()}:`) ? href : fallback
  }
  return /^[\w-]+(\.[\w-]+)+/.test(href) ? `https://${href}` : fallback
}

/** An image address safe to place inside a CSS url(). */
export function safeCssUrl(value: unknown): string {
  if (typeof value !== 'string' || !/^https?:\/\//i.test(value)) return ''
  return encodeURI(decodeURISafe(value)).replace(/['"()\\]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)
}

function decodeURISafe(value: string): string {
  try { return decodeURI(value) } catch { return value }
}
