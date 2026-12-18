// No Netlify account, real CLI config or network connection is used.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import { respond } from '../scripts/netlify-gate.mjs'
import { administer, openTesterStore, pipeOutput } from '../scripts/tester-admin.mjs'

const create = ['create', '--minutes', '120', '--pipe']
const rotate = (key) => ['rotate', key, '--minutes', '30', '--pipe']
const revoked = { revoked: true }
const username = 'tester-0123abcd'
const active = { sha256: '0'.repeat(64), expiresAt: Date.now() + 60_000 }

function fake() {
  const entries = new Map()
  const writes = []
  const store = {
    list: async () => ({ blobs: Array.from(entries.keys(), (key) => ({ key })) }),
    get: async (key, opts) => {
      assert.equal(opts.type, 'json')
      return entries.get(key)?.data ?? null
    },
    getWithMetadata: async (key, opts) => {
      assert.equal(opts.type, 'json')
      return entries.get(key) ?? null
    },
    setJSON: async (key, data, condition) => {
      writes.push({ key, condition })
      const current = entries.get(key)
      if (condition.onlyIfNew ? current : !current || current.etag !== condition.onlyIfMatch)
        return { modified: false }
      entries.set(key, { data, etag: 'etag' + writes.length })
      return { modified: true }
    },
  }
  const run = (args, piped = true) => administer(args, () => store, piped)
  return { entries, writes, store, run }
}

test('tester operations are pinned to the beta project and use strong consistency', () => {
  const fakeToken = 'unit-test-data'
  const store = openTesterStore(fakeToken, (options) => options)
  assert.equal(store.name, 'modiff-beta-testers')
  assert.equal(store.siteID, '12fd0919-3ab4-43f1-ba43-90cf15ebf011')
  assert.equal(store.consistency, 'strong')
  assert.equal(store.token, fakeToken)
  assert.throws(() => openTesterStore('', () => null))
})

test('the operator token stays on the production Netlify Blobs API for the fixed beta site', (t) => {
  const network = t.mock.method(globalThis, 'fetch', () => {
    throw Error('Unexpected request')
  })
  const store = openTesterStore('unit-test-data', (options) => options)
  const options = { headers: { authorization: 'Bearer unit-test-data' } }
  for (const url of [
    'https://storage.invalid/path',
    'https://api.netlify.com/api/v1/blobs/another-site/site:modiff-beta-testers/',
    'https://api.netlify.com/api/v1/sites',
    'http://api.netlify.com/api/v1/blobs/' + store.siteID + '/site:modiff-beta-testers/',
  ])
    assert.throws(() => store.fetch(url, options))
  assert.equal(network.mock.callCount(), 0)
})

test('two accounts have independent generated credentials, expiration and revocation', async () => {
  const { run, writes, entries } = fake()
  const start = Date.now()
  const first = await run(create)
  const second = await run(create)
  assert.equal(first.origin, 'https://modiff.sourav-das.in')
  assert.match(first.username, /^tester-[a-z0-9]{8,24}$/)
  assert.match(first.password, /^[a-zA-Z0-9_-]{43}$/)
  assert.equal(Buffer.from(first.password, 'base64url').length, 32)
  assert.notEqual(first.username, second.username)
  assert.notEqual(first.password, second.password)
  const expected = 'Basic ' + Buffer.from(first.username + ':' + first.password).toString('base64')
  const { data } = entries.get(first.username)
  assert.deepEqual(Object.keys(data).sort(), ['expiresAt', 'sha256'])
  assert.equal(data.sha256, createHash('sha256').update(expected).digest('hex'))
  assert(Number.isSafeInteger(data.expiresAt))
  assert(data.expiresAt >= start + 7_200_000 && data.expiresAt <= Date.now() + 7_200_000)
  assert.deepEqual(writes[0].condition, { onlyIfNew: true })
  const next = await run(rotate(first.username))
  assert.equal(next.username, first.username)
  assert.notEqual(next.password, first.password)
  assert.notEqual(entries.get(first.username).data.sha256, data.sha256)
  assert.deepEqual(writes[2].condition, { onlyIfMatch: 'etag1' })
  const off = await run(['revoke', first.username], false)
  assert.equal(off.status, 'revoked')
  assert.deepEqual(entries.get(first.username).data, revoked)
  assert.deepEqual(writes[3].condition, { onlyIfMatch: 'etag3' })
  const list = await run(['list'], false)
  assert.equal(list.length, 2)
  assert.deepEqual(
    list.find((item) => item.username === first.username),
    {
      username: first.username,
      status: 'revoked',
      expiresAt: null,
    },
  )
  assert.deepEqual(
    list.find((item) => item.username === second.username),
    {
      username: second.username,
      status: 'active',
      expiresAt: entries.get(second.username).data.expiresAt,
    },
  )
  for (const secret of [first.password, second.password, next.password, data.sha256])
    assert(!JSON.stringify([list, off, entries.get(second.username)]).includes(secret))
  await assert.rejects(run(rotate(first.username)))
  assert.equal(writes.length, 4)
})

test('reject invalid commands and unsafe output before accessing CLI credentials', async () => {
  let opened = 0
  const open = () => {
    opened++
    throw Error('Unexpected Netlify access')
  }
  for (const args of [
    [],
    ['list', '--pipe'],
    ['delete'],
    ['create'],
    create.slice(0, -1),
    ['revoke', 'modiff'],
    ['revoke', username, 'extra'],
    rotate('../tester-abcd1234'),
    rotate('modiff'),
    ...['0', '-1', '01', '1e2', '0.1', 'NaN', '129601', '15x'].map((n) => ['create', '--minutes', n, '--pipe']),
  ])
    await assert.rejects(administer(args, open, true))
  for (const args of [create, rotate(username)]) await assert.rejects(administer(args, open, false))
  assert.equal(opened, 0)
  assert(!pipeOutput(true, 0o010000))
  assert(!pipeOutput(false, 0o100600))
  assert(!pipeOutput(false, 0o020600))
  assert(pipeOutput(false, 0o010000))
  assert(pipeOutput(false, 0o140600))
})

test('no silent grants on concurrent writes, absent ETags, store errors or expired records', async () => {
  const { run, store, entries, writes } = fake()
  await assert.rejects(run(rotate(username)))
  await assert.rejects(run(['revoke', username]))
  for (const etag of [undefined, '', ' ', '*', 1]) {
    entries.set(username, { data: active, etag })
    await assert.rejects(run(['revoke', username]))
    await assert.rejects(run(rotate(username)))
  }
  entries.set(username, { data: { ...active, expiresAt: Date.now() - 1 }, etag: 'x' })
  assert.equal((await run(['list']))[0].status, 'expired')
  await assert.rejects(run(rotate(username)))
  assert.equal(writes.length, 0)
  entries.set(username, { data: active, etag: 'x' })
  for (const result of [{ modified: false }, { modified: true }]) {
    store.setJSON = async () => result
    await assert.rejects(run(create))
    await assert.rejects(run(rotate(username)))
    await assert.rejects(run(['revoke', username]))
  }
  assert.deepEqual(entries.get(username).data, active)
})

test('a real SDK client and Function gate agree on the full lifecycle with a simulated transport', async (t) => {
  const fakeToken = 'unit-test-data'
  const keyPath = '/api/v1/blobs/12fd0919-3ab4-43f1-ba43-90cf15ebf011/site:modiff-beta-testers/'
  const storage = 'https://storage.invalid'
  const entries = new Map()
  let version = 0
  t.mock.method(globalThis, 'fetch', async (input, options) => {
    const url = new URL(input)
    const headers = new Headers(options.headers)
    assert.equal(options.redirect, 'error')
    if (url.origin === 'https://api.netlify.com') {
      assert.equal(headers.get('authorization'), 'Bearer ' + fakeToken)
      assert(url.pathname.startsWith(keyPath))
      const key = url.pathname.slice(keyPath.length)
      assert.match(key, /^tester-[a-z0-9]{8,24}$/)
      return Response.json({ url: storage + '/' + key })
    }
    assert.equal(url.origin, storage)
    assert.equal(headers.get('authorization'), null)
    const current = entries.get(url.pathname)
    if (options.method === 'get')
      return current
        ? Response.json(current.data, { headers: { etag: current.etag } })
        : new Response(null, { status: 404 })
    assert.equal(options.method, 'put')
    if (current) assert.equal(headers.get('if-match'), current.etag)
    else assert.equal(headers.get('if-none-match'), '*')
    const etag = '"v' + ++version + '"'
    entries.set(url.pathname, { etag, data: JSON.parse(options.body) })
    return new Response(null, { headers: { etag } })
  })
  const store = openTesterStore(fakeToken)
  const run = (args) => administer(args, () => store, true)
  const access = async ({ origin, username, password }) => {
    const authorization = 'Basic ' + Buffer.from(username + ':' + password).toString('base64')
    const response = await respond(
      new Request(origin + '/app/', { headers: { authorization } }),
      '0'.repeat(64),
      { fetch: () => new Response('approved') },
      (key) => store.get(key, { type: 'json' }),
    )
    return response.status
  }
  const first = await run(create)
  const second = await run(create)
  assert.equal(await access(first), 200)
  assert.equal(await access({ ...first, password: second.password }), 401)
  const fresh = await run(rotate(first.username))
  assert.equal(await access(first), 401)
  assert.equal(await access(fresh), 200)
  await run(['revoke', first.username])
  assert.equal(await access(fresh), 401)
  assert.equal(await access(second), 200)
  entries.get('/' + second.username).data.expiresAt = Date.now()
  assert.equal(await access(second), 401)
})
