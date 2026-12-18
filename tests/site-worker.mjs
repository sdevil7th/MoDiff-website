// Check the actual standalone module against every reviewed asset and alias.
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { gunzipSync } from 'node:zlib'
import { digest, policyFailures } from './private-origin.mjs'
import { bundle } from '../scripts/site-worker.mjs'
import { audit } from '../scripts/release.mjs'

const [, , entry, receipt] = process.argv
assert(process.argv.length === 2 || process.argv.length === 4, 'Supply both the Worker and its manifest')
const manifest = receipt ? JSON.parse(readFileSync(receipt, 'utf8')) : audit()
async function loadModule() {
  if (entry) return import(pathToFileURL(entry))
  const wrongEdition = manifest.edition === 'invite' ? 'owner' : 'invite'
  assert.throws(() => bundle('dist', manifest, wrongEdition), /Wrong release edition/)
  assert.throws(() => bundle('dist', manifest), /Specify invite or owner/)
  const code = bundle('dist', manifest, manifest.edition)
  const dir = mkdtempSync(join(tmpdir(), 'modiff-site-'))
  const path = join(dir, 'origin.mjs')
  writeFileSync(path, code, { flag: 'wx' })
  try {
    return await import(pathToFileURL(path))
  } finally {
    unlinkSync(path)
    rmdirSync(dir)
  }
}
const { default: worker } = await loadModule()
const get = (path, method = 'GET', encoding = '') =>
  worker.fetch(new Request('https://localhost' + path, { method, headers: { 'Accept-Encoding': encoding } }))
async function check(path, status, file, method = 'GET') {
  const response = await get(path, method)
  assert.equal(response.status, status, path)
  assert.deepEqual(policyFailures(path === '/studio' ? '/studio/' : path, response.headers), [])
  assert.equal(response.headers.get('x-frame-options'), 'SAMEORIGIN')
  assert.match(response.headers.get('cache-control'), /no-store/)
  assert.equal(response.headers.get('set-cookie'), null)
  if (method !== 'GET') return assert.equal(response.body, null)
  if (file.path.endsWith('.js')) assert.equal(response.headers.get('content-type'), 'text/javascript')
  if (file.path.endsWith('.wasm')) assert.equal(response.headers.get('content-type'), 'application/wasm')
  assert.equal(digest(Buffer.from(await response.arrayBuffer())), file.sha256, path)
}
for (const file of manifest.files) {
  await check('/' + file.path, 200, file)
  await check('/' + file.path, 200, file, 'HEAD')
  if (file.path.endsWith('index.html')) {
    const path = '/' + file.path.slice(0, -10)
    await check(path + '?v=test', 200, file)
    if (path !== '/') await check(path.slice(0, -1), 200, file)
  }
}
const missing = manifest.files.find((file) => file.path === '404.html')
const runtime = manifest.files.find((file) => file.path.endsWith('.wasm'))
const wasm = '/' + runtime.path
const partSize = 256 * 1024
const packed = await get(wasm, 'GET', 'gzip')
assert.equal(packed.headers.get('content-encoding'), 'gzip')
const gzip = Buffer.from(await packed.arrayBuffer())
const count = Math.ceil(gzip.length / partSize)
assert(count > 1 && count <= 32)
const chunks = []
for (let index = 0; index < count; index++) {
  const path = wasm + '.part/' + index
  const expected = gzip.subarray(index * partSize, (index + 1) * partSize)
  for (const method of ['HEAD', 'GET']) {
    const response = await get(path, method, 'gzip')
    assert.equal(response.status, 200, path)
    assert.deepEqual(policyFailures(path, response.headers), [])
    assert.match(response.headers.get('cache-control'), /no-store/)
    assert.equal(response.headers.get('content-type'), 'application/octet-stream')
    assert.equal(response.headers.get('content-encoding'), null)
    assert.equal(response.headers.get('x-modiff-part'), index + '/' + count)
    assert.equal(response.headers.get('x-modiff-sha256'), digest(expected))
    if (method === 'HEAD') assert.equal(response.body, null)
    else {
      const chunk = Buffer.from(await response.arrayBuffer())
      assert.equal(chunk.length, expected.length)
      assert.equal(digest(chunk), digest(expected))
      chunks.push(chunk)
    }
  }
}
assert.equal(digest(gunzipSync(Buffer.concat(chunks))), runtime.sha256)
for (const suffix of ['', '-1', '00', '%30', '0/', '1x', String(count)]) {
  await check(wasm + '.part/' + suffix, 404, missing)
}
await check('/studio/nodes.bin.part/0', 404, missing)
await check(wasm + '.part/0', 405, null, 'POST')
for (const encoding of ['br, gzip;q=1', 'GZIP; q=0.125, deflate']) {
  const full = await get(wasm, 'GET', encoding)
  assert.equal(full.headers.get('content-encoding'), 'gzip', encoding)
  assert.equal(digest(Buffer.from(await full.arrayBuffer())), digest(gzip))
  assert.equal((await get(wasm, 'HEAD', encoding)).headers.get('content-encoding'), 'gzip')
}
for (const encoding of ['gzip;q=0.000, *;q=1', 'gzip;q=2', 'br, xgzip']) {
  assert.equal((await get(wasm, 'HEAD', encoding)).headers.get('content-encoding'), null)
}
await check('/404', 200, missing)
for (const path of ['/.openai/hosting.json', '/server/index.js', '/missing', '/studio/missing', '/_headers/']) {
  await check(path, 404, missing)
}
for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) await check('/', 405, null, method)
console.log(
  'Worker verified',
  manifest.files.length,
  'GET and HEAD responses, aliases, 404 and 405,',
  count,
  'WASM parts',
  manifest.build,
)
