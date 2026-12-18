// HTTP checks in isolated loopback servers for each static package. These
// prove the emitted bytes and directives, independently of hosted verification.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { gunzipSync } from 'node:zlib'
import { pageHeaders, studioHeaders } from '../scripts/headers.ts'
import { publicPackage } from '../scripts/public-package.mjs'
import { audit } from '../scripts/release.mjs'

const [source, output, ...rest] = process.argv.slice(2)
assert(!rest.length, 'Usage: node tests/public-package.mjs [manifest.json|--release] [output/path]')
const manifest = !source || source === '--release' ? audit() : JSON.parse(readFileSync(source, 'utf8'))
assert.throws(() => publicPackage({ ...manifest, edition: 'owner' }), /Only the invite edition/)
assert.throws(() => publicPackage({ ...manifest, build: 'stale' }), /differs from the audited manifest/)
const root = publicPackage(manifest, output, true)
const readme = readFileSync(join(root, 'space/README.md'), 'utf8')
assert.match(readme, /^---\ntitle: MoDiff Web\n/)
assert.match(readme, /\nsdk: static\napp_file: index.html\n/)
assert.doesNotMatch(readme, /\n(?:hf_oauth|app_build_command|suggested_hardware):/)
const { publicServer } = await import(pathToFileURL(join(root, 'server.mjs')))
const identity = (bytes) => createHash('sha256').update(bytes).digest('hex')
const runtime = manifest.files.find((item) => item.path.endsWith('.wasm'))
const prefix = '/' + runtime.path + '.part/'
const assets = manifest.files.filter((item) => item.path !== '_headers')
const release = JSON.parse(readFileSync(join(root, 'release.json'), 'utf8'))
assert.deepEqual(release.files.map((f) => f.path), release.spaceFiles.map((f) => f.path))
for (const [i, file] of release.files.entries()) {
  const space = release.spaceFiles[i]
  if (file.type !== 'text/html') {
    assert.deepEqual(space, file)
    continue
  }
  const original = readFileSync(join('dist', file.path), 'utf8')
  let expected = original.replace("img-src 'self' data: blob:;", "img-src 'self' https://*.cdn.hf.co data: blob:;")
  if (file.path === 'studio/index.html') {
    expected = expected.replace("connect-src 'self';", "connect-src 'self' https://*.cdn.hf.co;")
  }
  assert.notEqual(expected, original)
  assert.equal(readFileSync(join(root, 'netlify', file.path), 'utf8'), original)
  assert.equal(readFileSync(join(root, 'space', file.path), 'utf8'), expected)
  assert.deepEqual(space, { ...file, bytes: Buffer.byteLength(expected), sha256: identity(expected) })
}
const spaceAssets = new Map(release.spaceFiles.map((file) => [file.path, file]))

for (const netlify of [true, false]) {
  const server = publicServer(netlify)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const origin = 'http://127.0.0.1:' + server.address().port
    async function get(url, method = 'GET', status = 200) {
      const response = await fetch(origin + url, { method, redirect: 'error' })
      assert.equal(response.status, status, url)
      assert(!response.headers.has('www-authenticate') && !response.headers.has('set-cookie'))
      const path = url.split('?')[0]
      if (netlify && status === 200) {
        const policy = path === '/studio' || path.startsWith('/studio/') ? studioHeaders : pageHeaders
        for (const [key, value] of Object.entries(policy)) {
          assert.equal(response.headers.get(key), value, key + ' on ' + path)
        }
        assert.equal(response.headers.get('x-frame-options'), 'SAMEORIGIN')
      }
      if (method === 'HEAD') assert.equal(response.body, null)
      return response
    }
    async function check(url, file, method = 'GET') {
      const response = await get(url, method)
      const type = response.headers.get('content-type')
      assert.equal(Number(response.headers.get('content-length')), file.bytes)
      if (file.path.endsWith('.wasm')) assert.equal(type, 'application/wasm')
      if (/\.m?js$/.test(file.path)) assert.equal(type, 'text/javascript')
      if (method === 'GET') {
        const bytes = Buffer.from(await response.arrayBuffer())
        assert.equal(identity(bytes), file.sha256, url)
        if (type === 'text/html') {
          const html = bytes.toString()
          assert(html.includes('<meta http-equiv="Content-Security-Policy"'))
          assert(html.includes('<meta name="referrer" content="no-referrer">'))
        }
      }
    }
    for (const asset of assets) {
      const file = netlify ? asset : spaceAssets.get(asset.path)
      await check('/' + file.path, file)
      await check('/' + file.path, file, 'HEAD')
      if (file.path.endsWith('index.html')) {
        const directory = '/' + file.path.slice(0, -'index.html'.length)
        await check(directory + '?test=1', file)
        if (directory !== '/') await check(directory.slice(0, -1), file)
      }
    }
    const list = await get(prefix + 'manifest.json')
    assert.equal(list.headers.get('content-type'), 'application/json')
    const hashes = await list.json()
    assert.equal(hashes.length, 15)
    const chunks = []
    for (const [i, hash] of hashes.entries()) {
      const response = await get(prefix + i)
      assert.equal(response.headers.get('content-type'), 'application/octet-stream')
      assert.equal(response.headers.get('x-modiff-part'), netlify ? i + '/' + hashes.length : null)
      assert.equal(response.headers.get('x-modiff-sha256'), netlify ? hash : null)
      const bytes = Buffer.from(await response.arrayBuffer())
      assert.equal(identity(bytes), hash)
      assert(bytes.length <= 256 * 1024 && (i === hashes.length - 1 || bytes.length === 256 * 1024))
      chunks.push(bytes)
    }
    const compressed = Buffer.concat(chunks)
    assert.equal(compressed[9], 255)
    const decoded = gunzipSync(compressed, { maxOutputLength: runtime.bytes })
    assert.equal(identity(decoded), runtime.sha256)
    for (const path of ['/server.mjs', '/release.json', '/.env', '/.netlify/functions/beta', '/no-such-entry',
      prefix + '15', prefix + '00', prefix + '-1']) {
      const missing = await get(path, 'GET', 404)
      await missing.arrayBuffer()
    }
    await get('/app/', 'POST', 405)
    console.log('Verified public package on loopback', netlify ? 'Netlify' : 'Space',
      assets.length, 'assets, GET and HEAD,', hashes.length, 'WASM parts,', manifest.build)
  } finally {
    server.close()
    server.closeAllConnections()
  }
}
