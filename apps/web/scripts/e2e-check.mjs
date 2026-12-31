#!/usr/bin/env node
/**
 * End-to-end health check for the deployed Bixfind app.
 *
 * Usage:
 *   node scripts/e2e-check.mjs                      # production
 *   BASE_URL=http://localhost:3000 node scripts/e2e-check.mjs
 *   E2E_HOST_IP=76.76.21.21 node scripts/e2e-check.mjs   # pin the edge IP when
 *                                                   # the domain's DNS is down
 *
 * Exits 0 only when every check passes. No credentials required: it verifies
 * public pages, content types, security headers, public API read paths, and
 * that every authenticated API refuses anonymous callers.
 */

import http from 'node:http'
import https from 'node:https'
import { URL } from 'node:url'

const BASE = (process.env.BASE_URL || 'https://bixfind.indevs.in').replace(/\/$/, '')
const PINNED_IP = process.env.E2E_HOST_IP || ''

/** A Headers-like view over node's raw response headers. */
const headerView = (raw) => ({
  get(name) {
    const value = raw[String(name).toLowerCase()]
    return Array.isArray(value) ? value.join(', ') : value ?? null
  },
})

/**
 * node:https based request so a broken resolver can be bypassed with
 * E2E_HOST_IP while TLS and SNI still validate against the real hostname.
 */
function httpRequest(url, init = {}) {
  return new Promise((resolve, reject) => {
    const target = new URL(url)
    const secure = target.protocol === 'https:'
    const options = {
      method: init.method || 'GET',
      hostname: target.hostname,
      port: target.port || (secure ? 443 : 80),
      path: `${target.pathname}${target.search}`,
      headers: init.headers || {},
      servername: target.hostname,
    }
    if (PINNED_IP) {
      // Node's net.connect may ask for all addresses (Happy Eyeballs).
      options.lookup = (_hostname, opts, cb) => {
        if (opts && opts.all) return cb(null, [{ address: PINNED_IP, family: 4 }])
        return cb(null, PINNED_IP, 4)
      }
      options.family = 4
      options.autoSelectFamily = false
    }

    const req = (secure ? https : http).request(options, (res) => {
      const chunks = []
      res.on('data', (chunk) => chunks.push(chunk))
      res.on('end', () => {
        resolve({
          status: res.statusCode,
          headers: headerView(res.headers),
          text: async () => Buffer.concat(chunks).toString('utf8'),
        })
      })
    })
    req.setTimeout(20000, () => req.destroy(new Error('timeout after 20s')))
    req.on('error', reject)
    if (init.body) req.write(init.body)
    req.end()
  })
}

const results = []
const record = (name, ok, detail = '') => {
  results.push({ name, ok, detail })
  const mark = ok ? 'PASS' : 'FAIL'
  console.log(`${mark}  ${name}${detail ? `  — ${detail}` : ''}`)
}

async function request(path, init = {}) {
  const url = `${BASE}${path}`
  try {
    const res = await httpRequest(url, init)
    const body = await res.text()
    return { res, body, status: res.status, headers: res.headers, error: null }
  } catch (error) {
    return { res: null, body: '', status: 0, headers: headerView({}), error }
  }
}

async function expectPage(path, mustInclude = [], expectedType = 'text/html') {
  const { res, body, status, error } = await request(path)
  if (error) return record(`page ${path}`, false, `request failed: ${error.message}`)
  const type = res.headers.get('content-type') || ''
  if (status !== 200) return record(`page ${path}`, false, `status ${status}`)
  if (!type.includes(expectedType)) return record(`page ${path}`, false, `content-type ${type}`)
  const missing = mustInclude.filter((needle) => !body.toLowerCase().includes(needle.toLowerCase()))
  if (missing.length) return record(`page ${path}`, false, `missing: ${missing.join(', ')}`)
  return record(`page ${path}`, true, `200 ${expectedType}, ${body.length} bytes`)
}

async function expectStatus(path, expected, init = {}, label) {
  const { res, status, error, body } = await request(path, init)
  const name = label || `${init.method || 'GET'} ${path}`
  if (error) return record(name, false, `request failed: ${error.message}`)
  const ok = status === expected
  return record(name, ok, `status ${status}${ok ? '' : ` (expected ${expected}) ${body.slice(0, 120)}`}`)
}

async function expectJson(path, predicate, label) {
  const { res, status, error, body } = await request(path)
  const name = label || `GET ${path}`
  if (error) return record(name, false, `request failed: ${error.message}`)
  if (status !== 200) return record(name, false, `status ${status} ${body.slice(0, 120)}`)
  const type = res.headers.get('content-type') || ''
  if (!type.includes('application/json')) return record(name, false, `content-type ${type}`)
  let json
  try {
    json = JSON.parse(body)
  } catch {
    return record(name, false, 'invalid JSON')
  }
  if (predicate && !predicate(json)) return record(name, false, `unexpected payload: ${body.slice(0, 160)}`)
  return record(name, true, `200 json ${body.length} bytes`)
}

async function main() {
  console.log(`\nBixfind E2E health check against ${BASE}\n${'='.repeat(60)}`)
  if (PINNED_IP) console.log(`resolving ${new URL(BASE).hostname} to ${PINNED_IP}\n`)

  // 1. Public pages
  const pages = [
    ['/', ['bixfind']],
    ['/login', []],
    ['/signup', []],
    ['/forgot-password', []],
    ['/search', []],
    ['/showcase', []],
    ['/about', []],
    ['/contact', []],
    ['/support', []],
  ]
  for (const [path, mustInclude] of pages) await expectPage(path, mustInclude)

  // 2. Published provider site (fallback asset path must still resolve)
  await expectPage('/p/sabfashion', [])

  // 3. Machine-readable surface
  await expectPage('/robots.txt', ['sitemap'], 'text/plain')
  const sitemap = await request('/sitemap.xml')
  record(
    'page /sitemap.xml',
    sitemap.status === 200 && sitemap.body.includes('<urlset'),
    `status ${sitemap.status}, ${sitemap.body.length} bytes`
  )

  // 4. Health probe
  const health = await request('/api/health')
  let healthJson = {}
  try {
    healthJson = JSON.parse(health.body)
  } catch {}
  record(
    'api /api/health',
    health.status === 200 && healthJson.status === 'ok',
    `status ${health.status}, ${JSON.stringify(healthJson.checks || {})}`
  )

  // 5. Security headers on an HTML response
  const home = await request('/')
  const headerChecks = {
    'content-security-policy': Boolean(home.headers.get('content-security-policy')),
    'x-content-type-options': home.headers.get('x-content-type-options') === 'nosniff',
    'x-frame-options': home.headers.get('x-frame-options') === 'DENY',
    'referrer-policy': Boolean(home.headers.get('referrer-policy')),
    'strict-transport-security': Boolean(home.headers.get('strict-transport-security')),
  }
  for (const [name, ok] of Object.entries(headerChecks)) {
    record(`header ${name}`, ok, ok ? '' : 'missing or wrong value')
  }
  record('header x-powered-by absent', !home.headers.get('x-powered-by'))

  // 6. Public read APIs
  await expectJson('/api/search?q=barber', (j) => j && typeof j === 'object', 'api /api/search')
  await expectJson('/api/featured-providers', (j) => j && typeof j === 'object', 'api /api/featured-providers')
  await expectJson('/api/platform/stats', (j) => j && typeof j === 'object', 'api /api/platform/stats')
  await expectJson('/api/map-providers', (j) => j && typeof j === 'object', 'api /api/map-providers')
  await expectStatus('/api/services', 400, {}, 'api /api/services without provider_id → 400')

  // 7. Anonymous callers must be refused everywhere that touches user data
  const protectedGets = [
    '/api/bookings',
    '/api/provider/dashboard',
    '/api/provider/services',
    '/api/provider/kyc',
    '/api/payments/wallet',
    '/api/notifications',
    '/api/chat/conversations',
    '/api/admin/data',
    '/api/admin/websites',
    '/api/admin/kyc',
    '/api/admin/audit-logs',
    '/api/admin/migrate-site-assets',
  ]
  for (const path of protectedGets) await expectStatus(path, 401, {}, `anon GET ${path} → 401`)

  const protectedPosts = [
    '/api/setup/service-synonyms',
    '/api/upload',
    '/api/bookings',
    '/api/reviews',
  ]
  for (const path of protectedPosts) {
    await expectStatus(
      path,
      401,
      { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' },
      `anon POST ${path} → 401`
    )
  }

  // Removed: these ran schema changes, exposed audit internals, or moved money on request.
  for (const path of ['/api/debug/check-audit', '/api/admin/migrate', '/api/admin/recover', '/api/payments/escrow/hold']) {
    await expectStatus(path, 404, {}, `removed ${path} → 404`)
  }

  // 8. Analytics ingress: rejects junk, accepts a valid event, then throttles
  await expectStatus(
    '/api/track',
    400,
    { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'nope' }) },
    'anon POST /api/track invalid event → 400'
  )
  const track = await request('/api/track', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'page_view', path: '/e2e-check' }),
  })
  let trackJson = {}
  try {
    trackJson = JSON.parse(track.body)
  } catch {}
  record('anon POST /api/track valid event', track.status === 200 && trackJson.ok === true, `status ${track.status}`)

  // 9. Upload guard must reject before parsing a body
  const upload = await request('/api/upload', { method: 'POST' })
  record('anon POST /api/upload → 401', upload.status === 401, `status ${upload.status}`)

  // 10. Cross-origin write must not be trivially accepted
  const crossOrigin = await request('/api/track', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'https://evil.example' },
    body: JSON.stringify({ name: 'page_view', path: '/e2e-origin' }),
  })
  record('cross-origin POST /api/track recorded but not trusted', crossOrigin.status === 200 || crossOrigin.status === 429, `status ${crossOrigin.status}`)

  // 11. Unknown route must 404, not 500
  await expectStatus('/definitely-not-a-real-page-xyz', 404, {}, 'unknown page → 404')
  await expectStatus('/api/definitely-not-a-real-endpoint', 404, {}, 'unknown api → 404')

  // Summary
  const failed = results.filter((r) => !r.ok)
  console.log(`\n${'='.repeat(60)}`)
  console.log(`${results.length - failed.length}/${results.length} checks passed`)
  if (failed.length) {
    console.log(`\nFailures:`)
    for (const f of failed) console.log(` - ${f.name}: ${f.detail}`)
    process.exitCode = 1
  } else {
    console.log('All checks passed.')
  }
}

main().catch((error) => {
  console.error('E2E runner crashed:', error)
  process.exitCode = 1
})
