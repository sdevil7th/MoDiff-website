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

const tester = (username) =>
  'Basic ' + Buffer.from(username + ':' + randomBytes(32).toString('base64url')).toString('base64')
const record = (value) => ({
  sha256: createHash('sha256').update(value).digest('hex'),
  expiresAt: Date.now() + 60000,
})

test('each tester has independent access, expiry, rotation and revocation on every request', async () => {
  const first = 'tester-abcdefgh12'
  const second = 'tester-12345678'
  const a = tester(first), b = tester(second)
  const records = new Map([[first, record(a)], [second, record(b)]])
  const app = { fetch: () => new Response('ok') }
  const read = async (name) => records.get(name)
  const get = async (value, code, path = '/app/') => {
    const r = await respond(request(path, value), digest, code === 200 ? app : blocked, read)
    assert.equal(r.status, code)
    if (code === 401) {
      assert.match(r.headers.get('www-authenticate'), /^Basic realm=/)
      assert.equal(r.body, null)
    }
  }
  await get(a, 200)
  await get(b, 200)
  await get(tester(first), 401)
  await get(tester('tester-notregistered'), 401)
  const next = tester(first)
  records.set(first, record(next))
  await get(a, 401)
  await get(next, 200)
  records.set(first, { revoked: true })
  for (const path of ['/app/', '/studio/nodes.bin', '/assets/runtime.wasm.part/2']) {
    await get(next, 401, path)
    await get(b, 200, path)
    await get(header, 200, path)
  }
  for (const change of [{expiresAt: Date.now()}, {expiresAt: 'never'}, {sha256: ''}, {revoked: true}]) {
    records.set(second, { ...record(b), ...change })
    await get(b, 401)
  }
})

test('fail closed on storage outage, never read storage for unrelated requests or owner', async () => {
  let calls = 0
  const read = async () => { calls++; throw Error('internal storage error') }
  for (const value of [undefined, tester('other'), tester('tester-../12345678'), 'Basic ' + 'x'.repeat(1000)]) {
    assert.equal((await respond(request('/', value), digest, blocked, read)).status, 401)
  }
  assert.equal((await respond(request('/', header), digest, {fetch: () => new Response()}, read)).status, 200)
  const good = tester('tester-abcdefgh12')
  assert.equal((await respond(request('https://modiff-web-beta.netlify.app/', good), digest, blocked, read)).status, 401)
  assert.equal(calls, 0)
  const result = await respond(request('/', good), digest, blocked, read)
  assert.equal(calls, 1)
  assert.equal(result.status, 503)
  assert.equal(result.body, null)
})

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
