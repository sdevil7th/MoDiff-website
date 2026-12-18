// Check the actual generated function locally with a throwaway credential.
// Never authenticate to Netlify or read a real beta credential in CI.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { readdirSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { audit } from '../scripts/release.mjs'
import { digest, policyFailures } from './private-origin.mjs'
import handler, { config } from '../output/netlify/functions/beta.mjs'

const release = audit()
assert.equal(release.edition, 'invite')
assert.deepEqual(readdirSync('output/netlify/public'), ['404.html'])
assert.deepEqual(readdirSync('output/netlify/functions'), ['beta.mjs'])
assert.deepEqual(config, { path: '/*', preferStatic: false })
const auth = 'Basic ' + Buffer.from('modiff:' + randomBytes(32).toString('base64url')).toString('base64')
const request = (path, signed, encoding = 'gzip') =>
  handler(
    new Request('https://modiff.sourav-das.in' + path, {
      headers: { 'Accept-Encoding': encoding, ...(signed && { authorization: auth }) },
    }),
  )
delete process.env.MODIFF_ACCESS_SHA256
assert.equal((await request('/', true)).status, 503)
process.env.MODIFF_ACCESS_SHA256 = digest(auth)
for (const file of release.files) {
  const path = '/' + file.path
  const denied = await request(path, false)
  assert.equal(denied.status, 401)
  assert.equal(denied.body, null)
  const response = await request(path, true)
  assert.equal(response.status, 200, path)
  assert.deepEqual(policyFailures(path, response.headers), [])
  const raw = Buffer.from(await response.arrayBuffer())
  const compressed = response.headers.get('content-encoding') === 'gzip'
  assert.equal(digest(compressed ? gunzipSync(raw) : raw), file.sha256, path)
  assert(raw.length < 4500000, 'Buffered response exceeds size budget for ' + path)
  if (file.path.endsWith('.wasm')) {
    assert(compressed)
    const size = 256 * 1024
    const count = Math.ceil(raw.length / size)
    for (let index = 0; index < count; index++) {
      const url = path + '.part/' + index
      const denied = await request(url, false)
      assert.equal(denied.status, 401)
      assert.equal(denied.body, null)
      assert.equal(denied.headers.get('x-modiff-sha256'), null)
      const part = await request(url, true)
      assert.equal(part.status, 200)
      assert.equal(part.headers.get('x-modiff-part'), index + '/' + count)
      assert.equal(part.headers.get('content-encoding'), null)
      assert.match(part.headers.get('cache-control'), /no-store/)
      const expected = digest(raw.subarray(index * size, (index + 1) * size))
      assert.equal(part.headers.get('x-modiff-sha256'), expected)
      assert.equal(digest(Buffer.from(await part.arrayBuffer())), expected)
      assert.equal((await request(url, false)).status, 401)
    }
    const identity = await request(path, true, 'gzip;q=0')
    assert.equal(identity.headers.get('content-encoding'), null)
    assert.equal(digest(Buffer.from(await identity.arrayBuffer())), file.sha256)
  }
}
assert.equal((await request('/app/', true)).status, 200)
assert.equal((await request('/nothing-here', true)).status, 404)
assert.equal((await request('/app/', false)).status, 401)
console.log('Verified protected Netlify function', release.files.length, 'files', release.build)
