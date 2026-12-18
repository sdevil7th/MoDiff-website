import { hosted, privateGet, digest, applicationBody, policyFailures } from './private-origin.mjs'
import { mkdir, writeFile } from 'node:fs/promises'
import { audit } from '../scripts/release.mjs'
import assert from 'node:assert/strict'
const manifest = audit()
const key = [
  'index.html',
  'app/index.html',
  'studio/index.html',
  'studio/nodes.bin',
  'robots.txt',
  '404.html',
  '_headers',
]
const inspect = process.argv.includes('--inspect-only')
const strict = process.argv.includes('--require-headers')
assert(!(strict && inspect), 'Preflight requires the full inventory')
const failures = new Map()
function inspectPolicy(path, response) {
  const mismatches = policyFailures(path, response.headers)
  if (strict) {
    if (response.headers.get('x-frame-options') !== 'SAMEORIGIN') mismatches.push('X-Frame-Options')
    if (response.headers.get('cache-control') !== 'private, no-store, no-transform')
      mismatches.push('Cache-Control')
  }
  for (const name of mismatches) {
    const entry = failures.get(name) || { count: 0, firstPath: path }
    entry.count++
    failures.set(name, entry)
  }
}
const files = manifest.files.filter((f) => !inspect || key.includes(f.path) || /\.wasm$/.test(f.path))
const results = []
async function request(path, auth) {
  for (let i = 0; i < 3; i++) {
    const r = await privateGet(path, auth)
    if ([429, 500, 502, 503, 504].includes(r.status) && i < 2) {
      await r.body?.cancel()
      await new Promise((resolve) => setTimeout(resolve, 2000 * (i + 1)))
      continue
    }
    return r
  }
}
async function denied(path) {
  const response = await request(path, false)
  assert.equal(response.status, 401, path)
  assert(response.headers.get('content-type')?.startsWith('text/html'), path)
  const html = await response.text()
  assert(html.includes('Sign in required') && html.includes('Continue with ChatGPT'), path)
  assert(
    !html.includes('modiff-version') && !html.includes('/studio/offline.js') && !html.includes('/assets/index-'),
    path,
  )
  return response.status
}
const queue = files.slice()
await Promise.all(
  Array.from({ length: 6 }, async () => {
    while (queue.length) {
      const f = queue.shift()
      const path = f.path === '404.html' ? '/404' : '/' + f.path.replace(/(^|\/)index\.html$/, '$1')
      const response = await request(path, true)
      inspectPolicy(path, response)
      const bytes = Buffer.from(await response.arrayBuffer())
      const hash = digest(f.path.endsWith('html') ? applicationBody(bytes) : bytes)
      const anonymous = await denied(path)
      const pick = (key) => response.headers.get(key)
      const item = {
        path,
        status: response.status,
        anonymous,
        match: hash === f.sha256,
        rawMatch: digest(bytes) === f.sha256,
        type: pick('content-type'),
        csp: pick('content-security-policy'),
        robots: pick('x-robots-tag'),
        cache: pick('cache-control'),
        frame: pick('x-frame-options'),
        referrer: pick('referrer-policy'),
        permissions: pick('permissions-policy'),
        nosniff: pick('x-content-type-options'),
      }
      results.push(item)
      if (inspect || !item.match || item.anonymous !== 401)
        console.log(
          path,
          item.status,
          item.anonymous,
          item.match,
          item.type,
          item.robots,
          !!item.csp,
          bytes.length,
        )
    }
  }),
)
console.log(
  'Verified',
  results.filter((r) => r.match).length,
  'body hashes,',
  results.filter((r) => r.anonymous === 401).length,
  'denied anonymous requests',
)
for (const r of results) {
  assert.equal(r.anonymous, 401, r.path)
  assert.equal(r.status, 200, r.path)
  assert(r.match, r.path)
  if (strict) assert(r.rawMatch, 'Unexpected content transformation at ' + r.path)
  else if (!r.rawMatch) assert.equal(r.type, 'text/html', r.path)
  if (r.path.endsWith('.wasm')) assert.equal(r.type, 'application/wasm', r.path)
  if (r.path.endsWith('.js')) assert.match(r.type, /^(?:text|application)\/javascript/, r.path)
}
const missing = '/missing-beta-route'
await denied(missing)
const aliases = files.filter((f) => f.path.endsWith('.html'))
for (const file of aliases) {
  const path = '/' + file.path
  await denied(path)
  if (strict) {
    const alias = await request(path, true)
    assert.equal(alias.status, 200, path)
    inspectPolicy(path, alias)
    assert.equal(digest(Buffer.from(await alias.arrayBuffer())), file.sha256, path)
  }
}
const recovery = await request(missing, true)
inspectPolicy(missing, recovery)
console.log('Unknown route status', recovery.status)
assert.equal(recovery.status, 404)
const recovered = Buffer.from(await recovery.arrayBuffer())
assert.equal(
  digest(strict ? recovered : applicationBody(recovered)),
  manifest.files.find((f) => f.path === '404.html').sha256,
)
await mkdir('output/private', { recursive: true })
await writeFile(
  'output/private/' + (inspect ? 'inspect' : strict ? 'preflight' : 'check') + '.json',
  JSON.stringify(
    {
      origin: hosted,
      build: manifest.build,
      results,
      deniedAliases: aliases.map((f) => '/' + f.path),
      authorizedAliasesVerified: strict,
      loginPagesVerified: true,
      missing: recovery.status,
      headerMismatches: Object.fromEntries(failures),
    },
    null,
    2,
  ),
)
if (failures.size) {
  console.warn('HTTP policy mismatch. Keep access restricted.', Object.fromEntries(failures))
  if (strict) process.exitCode = 1
}
