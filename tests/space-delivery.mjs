import assert from 'node:assert/strict'

const site = 'https://sourav-das-modiff.static.hf.space'

// The Space and the model Hub deliver large files from the same CDN.
// Require a single redirect from a binary in the reviewed Space package.
export function isSpaceAsset(request, assets) {
  if (!assets || request.method() !== 'GET') return false
  const parent = request.redirectedFrom()
  if (!parent || parent.redirectedFrom() || parent.method() !== 'GET') return false
  const source = new URL(parent.url())
  const destination = new URL(request.url())
  return source.href === site + source.pathname &&
    assets.has(source.pathname) &&
    /(?:\.(?:bin|png|webp|wasm)|\.wasm\.part\/\d+)$/.test(source.pathname) &&
    destination.protocol === 'https:' && destination.hostname.endsWith('.cdn.hf.co') &&
    !destination.username && !destination.password && !destination.port
}

export function checkRobots(origin, bytes, packaged) {
  if (origin === site && packaged.equals(Buffer.from('User-agent: *\nDisallow: /\n')) &&
      bytes.equals(Buffer.from('User-agent: *\nAllow: /\n'))) return
  assert(bytes.equals(packaged), 'Unexpected robots.txt on test origin')
}
