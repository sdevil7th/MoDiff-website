import { test } from 'node:test'
import assert from 'node:assert/strict'
import { generationWeights } from '../src/generation/cache.ts'
import { createModelFetch } from '../src/generation/model-fetch.ts'

const { url, size, dataStart } = generationWeights[1]
const range = { headers: { Range: 'bytes=44721-44728' } }
const cdn = 'https://cdn.hf.co/tensors?signature=sample'

function setup(t) {
  const state = {
    meta: { size, dataStart, header: { test: {} }, acceptsRanges: true },
    chunks: [
      [[url, 44720, 44724], new Blob(['0123'])],
      [[url, 44723, 44727], new TextEncoder().encode('3456').buffer],
      [[url, 44727, 44730], new Blob(['789'])],
    ],
    requests: [],
    opened: 0,
    closed: 0,
  }
  const result = (value) => {
    const req = { result: value }
    queueMicrotask(() => req.onsuccess())
    return req
  }
  const stubs = {
    fetch: async (target, init) => {
      state.requests.push([target.href, init.method ?? 'GET'])
      return { status: 200, redirected: true, url: cdn }
    },
    indexedDB: {
      open: () => {
        state.opened++
        return result({
          close: () => state.closed++,
          transaction: () => {
            const tx = {
              objectStore: (name) =>
                name === 'meta'
                  ? { get: (key) => result(key === url ? state.meta : undefined) }
                  : {
                      getAllKeys: () => result(state.chunks.map(([key]) => key)),
                      get: (key) => result(state.chunks.find(([k]) => k.join() === key.join())?.[1]),
                    },
            }
            setImmediate(() => (state.abort ? tx.onabort?.() : tx.oncomplete?.()))
            return tx
          },
        })
      },
    },
    IDBKeyRange: { bound: (lower) => lower },
  }
  for (const [name, value] of Object.entries(stubs)) {
    const old = Object.getOwnPropertyDescriptor(globalThis, name)
    Object.defineProperty(globalThis, name, { configurable: true, value })
    t.after(() => {
      if (old) Object.defineProperty(globalThis, name, old)
      else delete globalThis[name]
    })
  }
  return state
}

test('serve exactly the requested subrange of overlapping Blob and ArrayBuffer chunks', async (t) => {
  const state = setup(t)
  const request = createModelFetch(new AbortController().signal)
  const hit = await request(url, range)
  assert.equal(hit.status, 206)
  assert.equal(hit.headers.get('content-length'), '8')
  assert.equal(hit.headers.get('content-range'), 'bytes 44721-44728/' + size)
  assert.equal(await hit.text(), '12345678')
  assert.deepEqual(state.requests, [])
  assert.equal(state.closed, state.opened)
  // Let the library revalidate metadata, and only trust this request's signed redirect.
  await request(url, { method: 'HEAD' })
  assert.equal(await (await request(cdn, range)).text(), '12345678')
  assert.deepEqual(state.requests, [[url, 'HEAD']])
  await assert.rejects(createModelFetch(new AbortController().signal)(cdn, range), /reviewed checkpoint/)
})

test('never serve gaps, wrong revisions, unrelated files, missing metadata or malformed values', async (t) => {
  const state = setup(t)
  const request = createModelFetch(new AbortController().signal)
  for (const spec of [
    'bytes=0-0',
    'bytes=44721-',
    'bytes=-5',
    'bytes=44721-44724,44725-44728',
    'bytes=44728-44721',
    'bytes=44721-44730',
  ]) {
    assert.equal((await request(url, { headers: { Range: spec } })).status, 200)
  }
  await assert.rejects(request(url.replace(/resolve\/[^/]+/, 'resolve/main'), range), /reviewed checkpoint/)
  assert.equal((await request(url + '.unrelated', range)).status, 200)
  const valid = state.meta
  for (const bad of [
    null,
    {},
    { ...valid, size: size - 1 },
    { ...valid, dataStart: 0 },
    { ...valid, header: null },
    { ...valid, acceptsRanges: false },
  ]) {
    state.meta = bad
    assert.equal((await request(url, range)).status, 200)
  }
  state.meta = valid
  const good = state.chunks[1]
  for (const bad of [
    [[url, 44725, 44727], new Blob(['56'])],
    [[url + '-different', 44723, 44727], good[1]],
    [good[0], new Blob(['too long'])],
    [good[0], new ArrayBuffer(2)],
    [good[0], new Uint8Array(4)],
    [good[0], undefined],
  ]) {
    state.chunks[1] = bad
    assert.equal((await request(url, range)).status, 200)
  }
  assert.equal(state.closed, state.opened)
})

test('missing or busy storage falls back and cancellation never starts a download', async (t) => {
  const state = setup(t)
  const controller = new AbortController()
  const request = createModelFetch(controller.signal)
  const pending = request(url, range)
  controller.abort()
  await assert.rejects(pending, { name: 'AbortError' })
  assert.deepEqual(state.requests, [])
  const next = createModelFetch(new AbortController().signal)
  state.abort = true
  assert.equal((await next(url, range)).status, 200)
  indexedDB.open = () => {
    throw Error('Storage unavailable')
  }
  assert.equal((await next(url, range)).status, 200)
  indexedDB.open = () => {
    const req = {}
    queueMicrotask(() => req.onblocked())
    return req
  }
  assert.equal((await next(url, range)).status, 200)
  assert.equal(state.requests.length, 3)
})

test('serialize concurrent Blob reads, retry transient errors and never return an unreadable 206', async (t) => {
  const state = setup(t)
  const request = createModelFetch(new AbortController().signal)
  const original = Blob.prototype.arrayBuffer
  let active = 0,
    peak = 0,
    attempts = 0,
    fail = false
  t.mock.method(Blob.prototype, 'arrayBuffer', async function () {
    attempts++
    peak = Math.max(peak, ++active)
    try {
      await new Promise((resolve) => setImmediate(resolve))
      if (attempts === 1 || fail) throw new DOMException('Busy', 'NotReadableError')
      return await original.call(this)
    } finally {
      active--
    }
  })
  const results = await Promise.all([request(url, range), request(url, range)])
  assert.equal(peak, 1)
  assert.equal(attempts, 3)
  assert.equal(state.opened, state.closed)
  for (const result of results) assert.equal(await result.text(), '12345678')
  assert.equal(state.requests.length, 0)
  fail = true
  assert.equal((await request(url, range)).status, 200)
  assert.equal(state.requests.length, 1)
})
