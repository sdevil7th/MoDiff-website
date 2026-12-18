import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import test from 'node:test'
import { respond } from '../scripts/netlify-gate.mjs'

const origin = 'https://modiff.sourav-das.in'
const header = 'Basic ' + Buffer.from('modiff:' + randomBytes(32).toString('base64url')).toString('base64')
const digest = createHash('sha256').update(header).digest('hex')
const blocked = { fetch: () => assert.fail('The beta was served without access') }
const request = (path, authorization, method = 'GET') =>
  new Request(new URL(path, origin), { method, headers: authorization ? { authorization } : {} })

test('missing configuration, incorrect credentials and other origins fail closed', async () => {
  for (const value of [undefined, '', 'unconfigured', digest.slice(1)]) {
    assert.equal((await respond(request('/', header), value, blocked)).status, 503)
  }
  for (const path of ['/', '/app/', '/studio/nodes.bin', '/assets/hidden.js', '/missing']) {
    for (const auth of [undefined, 'Bearer invalid', header + 'x']) {
      const r = await respond(request(path, auth), digest, blocked)
      assert.equal(r.status, 401)
      assert.match(r.headers.get('www-authenticate'), /^Basic realm=/)
      assert.match(r.headers.get('cache-control'), /no-store/)
      assert.equal(r.body, null)
    }
  }
  const alias = 'https://modiff-web-beta.netlify.app/'
  assert.equal((await respond(request(alias, header), digest, blocked)).status, 403)
  assert.equal((await respond(request(alias), digest, blocked)).headers.get('www-authenticate'), null)
  assert.equal((await respond(request('http://modiff.sourav-das.in/', header), digest, blocked)).status, 503)
  assert.equal((await respond(request('/', header, 'POST'), digest, blocked)).status, 405)
})

test('only the requested path and accepted encoding reach the static module', async () => {
  const req = request('/studio/?sample=discard', header)
  req.headers.set('cookie', 'test=discard')
  req.headers.set('accept-encoding', 'gzip')
  const r = await respond(req, digest, {
    fetch(clean) {
      assert.equal(clean.url, origin + '/studio/')
      assert.deepEqual([...clean.headers.keys()], ['accept-encoding'])
      assert.equal(clean.headers.get('accept-encoding'), 'gzip')
      return new Response('editor')
    },
  })
  assert.equal(await r.text(), 'editor')
  assert.match(r.headers.get('vary'), /Authorization/)
  assert.equal(r.headers.get('netlify-cdn-cache-control'), 'no-store')
  assert.equal((await respond(request('/studio/'), digest, blocked)).status, 401)
})
