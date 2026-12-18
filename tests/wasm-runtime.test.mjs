import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { gzipSync } from 'node:zlib'
import { hostedRuntime } from '../src/assist/wasm-runtime.ts'
import { AssistError } from '../src/assist/protocol.ts'

const binary = readFileSync('node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm')
const compressed = gzipSync(binary, { level: 9 })
const size = 262144
const count = Math.ceil(compressed.length / size)
const url = new URL('https://modiff.sourav-das.in/assets/ort-wasm-simd-threaded-1234abcd.wasm')
const digest = (body) => createHash('sha256').update(body).digest('hex')
const piece = (index) => compressed.subarray(index * size, (index + 1) * size)
const reply = (body, position, headers) =>
  new Response(body, {
    headers: {
      'Content-Type': 'application/octet-stream',
      'X-MoDiff-Part': position,
      'X-MoDiff-SHA256': digest(body),
      ...headers,
    },
  })

function setup(t, serve, manifest = () => Response.json(Array.from({length: count}, (_, i) => digest(piece(i))))) {
  const prior = Object.getOwnPropertyDescriptor(globalThis, 'location')
  Object.defineProperty(globalThis, 'location', { configurable: true, value: { origin: url.origin } })
  t.after(() => {
    if (prior) Object.defineProperty(globalThis, 'location', prior)
    else delete globalThis.location
  })
  const calls = []
  const progress = []
  t.mock.method(globalThis, 'fetch', async (path, options) => {
    if (path.endsWith('/manifest.json')) return manifest(options)
    const index = Number(path.split('/').at(-1))
    calls.push({ path, index, options })
    return serve(index, calls.length, options.signal) ?? reply(piece(index), index + '/' + count)
  })
  return {
    calls,
    progress,
    run: (asset = url) => hostedRuntime(asset, (p) => progress.push(p)),
  }
}

test('a dropped or truncated runtime fragment retries in place and only the pinned WASM reaches ORT', async (t) => {
  const faults = new Set([2, 3, 5])
  const { calls, progress, run } = setup(t, (index) => {
    if (!faults.delete(index)) return
    if (index === 2) throw TypeError('disconnected')
    if (index === 3) return reply(piece(index).subarray(0, size - 1), index + '/' + count)
    if (index === 5) return reply(piece(index), index + '/' + count, { 'X-MoDiff-SHA256': 'f'.repeat(64) })
  })
  assert.deepEqual(Buffer.from(await run()), binary)
  assert.deepEqual(
    calls.map(({ index }) => index).sort((a, b) => a - b),
    [0, 1, 2, 2, 3, 3, 4, 5, 5, ...Array.from({ length: count - 6 }, (_, i) => i + 6)],
  )
  assert.equal(progress.filter((p) => p.label.startsWith('Retrying')).length, 3)
  for (const { path, index, options } of calls) {
    assert.equal(path, url.href + '.part/' + index)
    assert.equal(options.cache, 'no-store')
    assert.equal(options.mode, 'same-origin')
    assert.equal(options.redirect, 'error')
    assert.equal(options.credentials, 'omit')
    assert.equal(options.referrerPolicy, 'no-referrer')
  }
})

test('stalled runtime attempts abort with a bounded deadline and no raw error detail', async (t) => {
  const deadlines = []
  const original = setTimeout
  t.mock.method(globalThis, 'setTimeout', (fn, ms) => {
    deadlines.push(ms)
    return original(fn, 1)
  })
  const { calls, run } = setup(
    t,
    (_index, _attempt, signal) =>
      new Promise((_, reject) => {
        signal.addEventListener('abort', () => reject(new Error('sensitive detail')))
      }),
  )
  await assert.rejects(
    run(),
    (error) =>
      error instanceof AssistError && /interrupted/.test(error.message) && !error.message.includes('sensitive'),
  )
  assert.deepEqual(deadlines, [40000, 40000, 500, 40000, 1000, 40000])
  assert.equal(calls.length, 3)
})

test('invalid, inconsistent or oversized part metadata and access denials never reach execution', async (t) => {
  const replies = [
    new Response(null, { status: 401 }),
    new Response(null, { status: 403 }),
    reply(piece(0), '1/15'),
    reply(piece(0), '0/0'),
    reply(piece(0), '0/33'),
    reply(piece(0), '0/15', { 'Content-Type': 'text/html' }),
    reply(piece(0), '0/15', { 'X-MoDiff-SHA256': '' }),
    reply(Buffer.alloc(size + 1), '0/15'),
    reply(piece(0), '0/15'),
    reply(piece(1), '1/16'),
  ]
  const { calls, run } = setup(t, () => replies.shift())
  for (let i = 0; i < 2; i++) await assert.rejects(run(), /could not load the browser runtime/)
  for (let i = 0; i < 7; i++) await assert.rejects(run(), /verification/)
  assert.deepEqual(
    calls.map((c) => c.index),
    [0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 2, 3, 4],
  )
})

test('valid piece hashes cannot authorize different, corrupt or oversized executable bytes', async (t) => {
  const { writes } = cacheFixture(t)
  const replies = [
    Buffer.from('invalid gzip data'),
    gzipSync(Buffer.alloc(binary.length - 1)),
    gzipSync(Buffer.alloc(binary.length)),
    gzipSync(Buffer.alloc(binary.length + 1)),
  ]
  const { run } = setup(t, () => reply(replies.shift(), '0/1'), () => Response.json([digest(replies[0])]))
  for (let i = 0; i < 4; i++) await assert.rejects(run(), /verification/)
  assert.deepEqual(writes, [])
})

test('only approved origins with the packaged runtime path can request parts', async (t) => {
  const { calls, run } = setup(t, () => {})
  for (const asset of [
    new URL(url.pathname, 'https://example.org'),
    new URL('/app/', url),
    new URL('?q=1', url),
    new URL('#fragment', url),
    new URL(url.pathname, 'https://user@modiff.sourav-das.in'),
  ])
    await assert.rejects(run(asset), /verification/)
  for (const origin of ['https://modiff-web-beta.netlify.app', 'http://localhost:5173', 'http://127.0.0.1',
    'https://sourav-das-modiff.static.hf.space.invalid', 'https://other.hf.space']) {
    globalThis.location.origin = origin
    assert.equal(await run(), undefined)
  }
  assert.equal(calls.length, 0)
})

test('the public Space verifies the same parts, and rejects cross-origin runtime requests', async (t) => {
  const { calls, run } = setup(t, (index) => new Response(piece(index)))
  const origin = 'https://sourav-das-modiff.static.hf.space'
  globalThis.location.origin = origin
  await assert.rejects(run(url), /verification/)
  assert.deepEqual(Buffer.from(await run(new URL(url.pathname, origin))), binary)
  assert.equal(calls.length, count)
  assert(calls.every(({ path }) => new URL(path).origin === origin))
})

test('invalid static manifests cannot trigger part requests', async (t) => {
  const invalid = [[], Array(33).fill('a'.repeat(64)), ['invalid'], [123], null, 'bad data']
  const { calls, run } = setup(t, () => {}, () => Response.json(invalid.shift()))
  while (invalid.length) await assert.rejects(run(), /verification/)
  assert.equal(calls.length, 0)
})

const space = 'https://sourav-das-modiff.static.hf.space'
const cdn = 'https://us.aws.cdn.hf.co/runtime?signature=private'
const redirect = (response, url = cdn) =>
  Object.defineProperties(response, { redirected: { value: true }, url: { value: url } })

test('only numbered Space pieces use anonymous CORS and verified CDN redirects', async (t) => {
  const manifests = []
  const { calls, run } = setup(
    t,
    (i) => redirect(new Response(piece(i))),
    (options) => {
      manifests.push(options)
      return Response.json(Array.from({ length: count }, (_, i) => digest(piece(i))))
    },
  )
  for (const origin of [space, 'http://127.0.0.1:4963']) {
    globalThis.location.origin = origin
    assert.deepEqual(Buffer.from(await run(new URL(url.pathname, origin))), binary)
    const options = manifests.at(-1)
    assert.equal(options.mode, 'same-origin')
    assert.equal(options.redirect, 'error')
    assert.equal(options.credentials, 'omit')
    for (const { path, index, options } of calls.splice(0)) {
      assert.equal(path, origin + url.pathname + '.part/' + index)
      assert.equal(options.mode, 'cors')
      assert.equal(options.redirect, 'follow')
      assert.equal(options.credentials, 'omit')
      assert.equal(options.referrerPolicy, 'no-referrer')
      assert.equal(options.cache, 'no-store')
      assert.equal(options.headers, undefined)
    }
  }
})

test('Space manifest redirects, untrusted final URLs and non-Space redirects fail without leaking URLs', async (t) => {
  let target = cdn
  let redirectManifest = true
  const { calls, run } = setup(
    t,
    (i) => redirect(new Response(piece(i)), target),
    () => {
      const response = Response.json(Array.from({ length: count }, (_, i) => digest(piece(i))))
      return redirectManifest ? redirect(response) : response
    },
  )
  const rejected = () =>
    assert.rejects(run(new URL(url.pathname, location.origin)),
      (e) => e instanceof AssistError && /verification/.test(e.message) && !/https|private/.test(e.message))
  globalThis.location.origin = space
  await rejected()
  assert.equal(calls.length, 0)
  redirectManifest = false
  for (const dest of [
    '', 'private', 'http://us.aws.cdn.hf.co', 'https://cdn.hf.co', 'https://us.aws.hf.co',
    'https://evilcdn.hf.co', 'https://us.cdn.hf.co.invalid', 'https://user:pass@us.cdn.hf.co',
    'https://us.cdn.hf.co:443', 'https://us.cdn.hf.co:8080',
  ]) {
    target = dest + '/runtime?signature=private'
    await rejected()
  }
  target = cdn
  for (const origin of [url.origin, 'http://127.0.0.1:4962']) {
    globalThis.location.origin = origin
    await rejected()
    assert.equal(calls.at(-1).options.mode, 'same-origin')
    assert.equal(calls.at(-1).options.redirect, 'error')
  }
})

test('a Space redirect cannot bypass the piece hash or 256 KiB limit', async (t) => {
  const { calls, run } = setup(t, (_, attempt) =>
    redirect(new Response(attempt === 1 ? Buffer.alloc(size) : Buffer.alloc(size + 1))))
  globalThis.location.origin = space
  await assert.rejects(run(new URL(url.pathname, space)), /verification/)
  assert.deepEqual(calls.map(({ index }) => index), [0, 0])
})

test('runtime requests overlap in a bounded pool and progress counts verified pieces in completion order', async (t) => {
  let active = 0, peak = 0
  const finished = []
  const { calls, progress, run } = setup(t, async (index) => {
    peak = Math.max(peak, ++active)
    await new Promise((resolve) => setTimeout(resolve, index === 1 ? 60 : 5))
    finished.push(index)
    active--
    return reply(piece(index), index + '/' + count)
  })
  assert.deepEqual(Buffer.from(await run()), binary)
  assert.equal(peak, 4)
  assert(finished.indexOf(1) > finished.indexOf(2))
  assert.deepEqual(calls.map((c) => c.index), Array.from({ length: count }, (_, i) => i))
  assert.deepEqual(progress.flatMap((p) => p.fraction === undefined ? [] : [p.fraction]),
    Array.from({ length: count }, (_, i) => (i + 1) / count))
})

function cacheFixture(t) {
  const writes = [], deletes = []
  const files = new Map()
  const cache = {
    async put(url, response) {
      writes.push(url)
      files.set(url, Buffer.from(await response.arrayBuffer()))
    },
    async match(url) {
      if (files.has(url)) return new Response(files.get(url))
    },
    async delete(url) {
      deletes.push(url)
      return files.delete(url)
    },
  }
  const prior = Object.getOwnPropertyDescriptor(globalThis, 'caches')
  const storage = { open: async (name) => name === 'modiff-runtime-v1' ? cache : undefined }
  Object.defineProperty(globalThis, 'caches', { configurable: true, value: storage })
  t.after(() => {
    if (prior) Object.defineProperty(globalThis, 'caches', prior)
    else delete globalThis.caches
  })
  return { storage, cache, files, writes, deletes }
}

test('a fresh worker verifies and reuses the compressed runtime without manifest or piece requests', async (t) => {
  const { files, writes } = cacheFixture(t)
  let manifests = 0
  const { run, calls } = setup(t, () => {}, () => {
    manifests++
    return Response.json(Array.from({ length: count }, (_, i) => digest(piece(i))))
  })
  assert.deepEqual(Buffer.from(await run()), binary)
  assert.deepEqual(Buffer.from(await run()), binary)
  assert.equal(manifests, 1)
  assert.equal(calls.length, count)
  assert.equal(writes.length, 1)
  assert(compressed.equals(files.get(writes[0])))
  assert.equal(new URL(writes[0]).origin, url.origin)
  const other = new URL('/assets/ort-wasm-simd-threaded-different.wasm', url)
  assert.deepEqual(Buffer.from(await run(other)), binary)
  assert.equal(manifests, 2)
  assert.equal(calls.length, count * 2)
})

test('cached runtime corruption, excess compressed bytes and decompression overflow require fresh verification', async (t) => {
  const { files, writes, deletes } = cacheFixture(t)
  const { run, calls } = setup(t, () => {})
  await run()
  const key = writes[0]
  assert(key)
  for (const corrupt of [
    Buffer.from('bad gzip'), gzipSync(Buffer.alloc(binary.length)), gzipSync(Buffer.alloc(binary.length + 1)),
    Buffer.alloc(32 * size + 1),
  ]) {
    files.set(key, corrupt)
    assert.deepEqual(Buffer.from(await run()), binary)
    assert(compressed.equals(files.get(key)))
  }
  assert.equal(calls.length, count * 5)
  assert.deepEqual(deletes, Array(4).fill(key))
})

test('the verified runtime remains usable when storage is denied or full', async (t) => {
  const { cache, storage } = cacheFixture(t)
  const { run, calls } = setup(t, () => {})
  cache.put = async () => { throw new Error('Quota') }
  assert.deepEqual(Buffer.from(await run()), binary)
  cache.match = async () => { throw new Error('Cache unavailable') }
  assert.deepEqual(Buffer.from(await run()), binary)
  storage.open = async () => { throw new Error('Storage disabled') }
  assert.deepEqual(Buffer.from(await run()), binary)
  assert.equal(calls.length, count * 3)
})

test('a permanent failure cancels pending siblings and leaves no partial executable cache entry', async (t) => {
  const { writes } = cacheFixture(t)
  const aborted = []
  const { calls, run } = setup(t, (i, _, signal) => {
    if (!i) return
    if (i === 1) return new Response(null, { status: 403 })
    return new Promise((_, reject) => signal.addEventListener('abort', () => {
      aborted.push(i)
      reject(signal.reason)
    }, { once: true }))
  })
  await assert.rejects(run(), /could not load the browser runtime/)
  assert.deepEqual(calls.map((r) => r.index), [0, 1, 2, 3, 4])
  assert.deepEqual(aborted.sort(), [2, 3, 4])
  assert.deepEqual(writes, [])
})
