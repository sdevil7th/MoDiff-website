import { test } from 'node:test'
import assert from 'node:assert/strict'
import { rangeCoverage, formatStorage, readInventory } from '../src/model-storage.ts'
import { generationWeights, generationConfigs } from '../src/generation/cache.ts'
import { ASSIST_MODELS, cacheName } from '../src/assist/protocol.ts'
import { MODEL } from '../src/generation/protocol.ts'

test('count overlapping and out-of-order Diffusers.js tensor ranges only once', () => {
  assert.equal(
    rangeCoverage(
      [
        ['file', 12, 23],
        ['file', 2, 8],
        ['file', 7, 13],
        ['file', 0, 1],
      ],
      'file',
    ),
    22,
  )
  assert.equal(
    rangeCoverage(
      [
        ['file', 0, 20],
        ['file', 0, 10],
        ['another', 20, 30],
      ],
      'file',
    ),
    20,
  )
})

test('ignore unrelated and malformed chunk keys', () => {
  assert.equal(
    rangeCoverage(
      [
        3,
        ['file', -1, 3],
        [],
        ['file', 3, 0],
        ['file', 1, 1],
        ['file', 0, Infinity],
        ['file', 2.5, 7],
        ['file', 1, Number.MAX_SAFE_INTEGER],
        ['file', 0, 22, 0],
        ['file', 8, 13],
      ],
      'file',
    ),
    5,
  )
})

test('storage sizes distinguish unavailable readings, small entries and quota', () => {
  assert.equal(formatStorage(), 'Unknown')
  assert.equal(formatStorage(0), '0 B')
  assert.equal(formatStorage(10000), '10 KB')
  assert.equal(formatStorage(3_296_919_366), '3.30 GB')
})

// Stand in for the browser request events. The inventory must never read
// multi-GB weight blobs or trigger a model download to populate the picker.
function storage(t, configs, chunks, meta) {
  const request = (result) => {
    const req = { result }
    queueMicrotask(() => req.onsuccess())
    return req
  }
  const db = {
    close() {},
    transaction: () => ({
      objectStore: (name) =>
        name === 'chunks'
          ? { getAllKeys: ([url]) => request(chunks.get(url) ?? []) }
          : { getKey: (url) => request(meta.has(url) ? url : undefined) },
    }),
  }
  const stubs = {
    caches: {
      has: async (name) => configs.has(name),
      open: async (name) => ({
        keys: async () => [...configs.get(name).keys()].map((url) => ({ url })),
        match: async ({ url }) => configs.get(name).get(url),
      }),
    },
    indexedDB: {
      databases: async () => [{ name: 'bonsai-image-v1' }],
      open: () => request(db),
    },
    IDBKeyRange: { bound: (lower) => lower },
  }
  for (const [key, value] of Object.entries(stubs)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key)
    Object.defineProperty(globalThis, key, { configurable: true, value })
    t.after(() => {
      if (original) Object.defineProperty(globalThis, key, original)
      else delete globalThis[key]
    })
  }
}

test('a prior sparse Bonsai cache needs all selected bytes, metadata and configuration', async (t) => {
  assert.equal(MODEL.revision, '2c24c81b934a658ba5590cf39088ba929985b4a8')
  const chunks = new Map(generationWeights.map(({ url, ranges }) => [url, ranges.map((r) => [url, ...r])]))
  assert.deepEqual(
    Array.from(chunks, ([url, ranges]) => rangeCoverage(ranges, url)),
    [1_772_451_584, 1_425_226_752, 99_241_030],
  )
  assert.equal(generationConfigs.length, 8)
  const meta = new Set(chunks.keys())
  const files = new Map(generationConfigs.map((url) => [url, true]))
  storage(t, new Map([['bonsai-image-v1', files]]), chunks, meta)
  const current = async () => (await readInventory()).models.generate
  const cached = await current()
  assert.equal(cached.cached, true)
  assert.equal(cached.detail, '3.30 GB in weight ranges · 3 of 3 components')
  const [url, start, end] = chunks.get(generationWeights[0].url).shift()
  // A single missing byte still invalidates Downloaded even if enough
  // unrelated bytes are available and all three components have data.
  const keys = chunks.get(url)
  keys.push([url, start + 2, end], [url, start - 1, start + 1])
  assert.equal((await current()).cached, false)
  assert.equal((await current()).status, 'Partial download')
  keys.push([url, start + 1, start + 2])
  assert.equal((await current()).cached, true)
  meta.delete(url)
  assert.equal((await current()).cached, false)
  meta.add(url)
  files.delete(generationConfigs[0])
  assert.equal((await current()).cached, false)
})

test('depth and caption use the pinned, readable cache files on this origin', async (t) => {
  const stores = new Map()
  storage(t, stores, new Map(), new Set())
  for (const task of ['depth', 'caption']) {
    const { id, revision, sha256 } = ASSIST_MODELS[task]
    const urls = Object.keys(sha256)
      .filter((key) => key !== 'chat_template.json')
      .map((key) => 'https://huggingface.co/' + id + '/resolve/' + revision + '/' + key)
    const current = async () => (await readInventory()).models[task]
    assert.equal((await current()).cached, false)
    const files = new Map(urls.map((url) => [url, new Response('test', { headers: { 'Content-Length': '4' } })]))
    stores.set(cacheName(task), files)
    assert.equal((await current()).cached, true)
    files.set(urls[0], new Response('error', { status: 500, headers: { 'Content-Length': '5' } }))
    assert.equal((await current()).cached, false)
    files.delete(urls[0])
    files.set(urls[0].replace(revision, 'other'), new Response('test', { headers: { 'Content-Length': '4' } }))
    assert.equal((await current()).cached, false)
  }
})
