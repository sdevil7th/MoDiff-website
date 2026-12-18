import { createHash, timingSafeEqual } from 'node:crypto'

// Never place the release in the publish directory. This handler is the only
// entry point. The server holds a digest of a random, high-entropy credential.
export async function respond(request, expected, app) {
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
  if (url.protocol !== 'https:' || !/^[a-f0-9]{64}$/.test(expected ?? ''))
    return new Response(null, { status: 503, headers })
  const auth = request.headers.get('authorization') || ''
  const supplied = createHash('sha256').update(auth).digest()
  if (!auth.startsWith('Basic ') || !timingSafeEqual(supplied, Buffer.from(expected, 'hex'))) {
    // Only ask users for credentials on the custom origin.
    if (url.origin === 'https://modiff.sourav-das.in')
      headers['WWW-Authenticate'] = 'Basic realm="MoDiff private beta", charset="UTF-8"'
    return new Response(null, { status: 401, headers })
  }
  if (url.origin !== 'https://modiff.sourav-das.in') return new Response(null, { status: 403, headers })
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
