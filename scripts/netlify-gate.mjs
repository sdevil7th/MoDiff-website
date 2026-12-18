import { createHash, timingSafeEqual } from 'node:crypto'

export const testerStore = 'modiff-beta-testers'
export const testerName = /^tester-[a-z0-9]{8,24}$/
const hex = /^[a-f0-9]{64}$/

// Parse only the exact generated format before using a username as a key.
// The digest binds the full canonical username and password together.
function testerKey(auth) {
  if (auth.length > 106 || !auth.startsWith('Basic ')) return
  const bytes = Buffer.from(auth.slice(6), 'base64')
  if (bytes.toString('base64') !== auth.slice(6)) return
  const [name, password, extra] = bytes.toString('latin1').split(':')
  if (extra !== undefined || !testerName.test(name) || password?.length !== 43) return
  const secret = Buffer.from(password, 'base64url')
  if (secret.length === 32 && secret.toString('base64url') === password) return name
}

async function allowed(auth, owner, readTester) {
  const supplied = createHash('sha256').update(auth).digest()
  if (timingSafeEqual(supplied, Buffer.from(owner, 'hex'))) return true
  const name = testerKey(auth)
  if (!name || !readTester) return false
  // A strong read per request makes a revoked credential fail on the next
  // file or runtime part, including in an already authenticated browser.
  const entry = await readTester(name)
  if (
    !entry ||
    Object.keys(entry).sort().join(',') !== 'expiresAt,sha256' ||
    !Number.isSafeInteger(entry.expiresAt) ||
    entry.expiresAt <= Date.now() ||
    typeof entry.sha256 !== 'string' ||
    !hex.test(entry.sha256)
  ) return false
  return timingSafeEqual(supplied, Buffer.from(entry.sha256, 'hex'))
}

// Never place the release in the publish directory. This handler is the only
// entry point. Only digests of generated high-entropy credentials are stored.
export async function respond(request, expected, app, readTester) {
  const headers = {
    'Cache-Control': 'private, no-store, no-transform',
    'Netlify-CDN-Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'X-Robots-Tag': 'noindex, nofollow',
    'Referrer-Policy': 'no-referrer',
    'X-Frame-Options': 'DENY',
    'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
    Vary: 'Authorization, Accept-Encoding',
  }
  const url = new URL(request.url)
  if (url.protocol !== 'https:' || typeof expected !== 'string' || !hex.test(expected))
    return new Response(null, { status: 503, headers })
  const auth = request.headers.get('authorization') || ''
  const custom = url.origin === 'https://modiff.sourav-das.in'
  let authorized
  try {
    authorized = auth.startsWith('Basic ') && await allowed(auth, expected, custom && readTester)
  } catch {
    return new Response(null, { status: 503, headers: { ...headers, 'Retry-After': '5' } })
  }
  if (!authorized) {
    // Only ask users for credentials on the custom origin.
    if (custom)
      headers['WWW-Authenticate'] = 'Basic realm="MoDiff private beta", charset="UTF-8"'
    return new Response(null, { status: 401, headers })
  }
  if (!custom) return new Response(null, { status: 403, headers })
  // No credentials, cookies, query strings or request bodies cross this boundary.
  if (!['GET', 'HEAD'].includes(request.method))
    return new Response(null, { status: 405, headers: { ...headers, Allow: 'GET, HEAD' } })
  url.search = ''
  const result = await app.fetch(
    new Request(url, {
      method: request.method,
      headers: { 'Accept-Encoding': request.headers.get('accept-encoding') || '' },
    }),
  )
  result.headers.set('Vary', headers.Vary)
  result.headers.set('Netlify-CDN-Cache-Control', 'no-store')
  result.headers.set('Cache-Control', headers['Cache-Control'])
  return result
}
