import assert from 'node:assert/strict'
import { test } from 'node:test'
import { SUPPORTED_MODELS } from '@huggingface/diffusers'
import {
  MEDIA_MODELS,
  MEDIA_TASKS,
  mediaResources,
  runMedia,
  disposeMedia,
  clearMediaCache,
  validateMedia,
} from '../src/media/index.ts'
import { mediaFetch } from '../src/media/request.ts'
import { beginMediaCache, coverage, readMediaCache, recordMediaCache } from '../src/media/cache.ts'
import { GpuFailure } from '../src/generation/device.ts'

const input = { task: 'text_to_video', seed: 5, prompt: 'Snow falling over the bay' }
const png = new Blob(['fixture'], { type: 'image/png' })

test('four starters use three immutable media snapshots and only supported GGUF companions', () => {
  assert.deepEqual(Object.values(MEDIA_TASKS).sort(), ['ace', 'qwen', 'qwen', 'wan'])
  const all = []
  for (const [key, model] of Object.entries(MEDIA_MODELS)) {
    const { weights, configs } = mediaResources(key)
    const entry = SUPPORTED_MODELS[model.id]
    assert.equal(entry.kind, 'pipeline')
    assert.match(model.revision, /^[a-f0-9]{40}$/)
    assert(weights.length >= 3)
    assert(configs.length >= 7)
    for (const url of [...weights, ...configs]) {
      assert.match(url, /^https:\/\/huggingface\.co\/[\w.-]+\/[\w.-]+\/resolve\/[a-f0-9]{40}\/[\w./-]+$/)
      if (url.endsWith('.gguf')) {
        const [owner, id, , , filename] = new URL(url).pathname.slice(1).split('/')
        const repo = owner + '/' + id
        const files = repo === model.id ? entry.gguf : entry.text_encoder_gguf.find((x) => x.repo === repo).files
        assert(files.includes(filename))
      }
      all.push(url)
    }
  }
  assert.equal(all.length, 36)
  assert.equal(new Set(all).size, 36)
  assert.throws(() => mediaResources('__proto__'))
})

test('pinned media fetch, local optional index queries, redirect and method isolation', async () => {
  const { weights, configs } = mediaResources('wan')
  const other = mediaResources('ace')
  const controller = new AbortController()
  const redirect = 'https://cdn.hf.co/file?sig=private'
  const seen = []
  const fetch = mediaFetch('wan', controller.signal, async (url, opts) => {
    assert.equal(opts.credentials, 'omit')
    assert.equal(opts.referrerPolicy, 'no-referrer')
    seen.push(url)
    return { status: 206, url: redirect, redirected: true }
  })
  const range = { headers: { Range: 'bytes=0-42' } }
  for (const url of [
    redirect,
    other.configs[0],
    other.weights[0],
    configs[0] + '?token=x',
    configs[0].replace(MEDIA_MODELS.wan.revision, 'main'),
  ]) {
    await assert.rejects(fetch(url, range), /blocked/)
  }
  await assert.rejects(fetch(weights[0]), /range/)
  await assert.rejects(fetch(configs[0], { method: 'POST' }))
  await assert.rejects(fetch(configs[0], { headers: { Authorization: 'Bearer x' } }))
  const { id, revision } = MEDIA_MODELS.wan
  const api = 'https://huggingface.co/api/models/' + id + '/revision/' + revision
  const { siblings } = await (await fetch(api)).json()
  assert(siblings.some((f) => f.rfilename === 'model_index.json'))
  assert(!siblings.some((f) => f.rfilename.endsWith('.index.json')))
  assert.deepEqual(seen, [])
  await fetch(weights[0], range)
  await fetch(redirect, range)
  assert.deepEqual(seen, [weights[0], redirect])
  controller.abort()
  await assert.rejects(fetch(configs[0]), { name: 'AbortError' })
})

test('sparse media cache keeps holes and ignores malformed or unrelated ranges', () => {
  const {
    weights: [a, b],
  } = mediaResources('ace')
  assert.deepEqual(
    coverage(
      [
        [a, 1, 9],
        [a, 7, 10],
        [b, 10, 14],
        [a, 12, 15],
        [a, 15, 16],
        [a, '16', 17],
        [a, 16, 22],
      ],
      a,
      20,
    ),
    [
      [1, 10],
      [12, 16],
    ],
  )
  assert.deepEqual(coverage([[a, 1, 9]], a, Infinity), [])
})

function mediaStorage(t, key) {
  const { weights, configs } = mediaResources(key)
  const chunks = new Map(weights.map((url) => [url, [[url, 12, 20]]]))
  const files = new Map(configs.map((url) => [url, new Response()]))
  const values = new Map()
  const meta = new Map(weights.map((url) => [url, url.endsWith('.gguf')
    ? { size: 64, headerBytes: new Uint8Array(64) }
    : { size: 64, header: {}, dataStart: 12 }]))
  const request = (result) => {
    const r = { result }
    queueMicrotask(() => r.onsuccess())
    return r
  }
  const db = {
    close() {},
    transaction() {
      const tx = {
        objectStore: (name) => ({
          get: (key) => request(name === 'meta' ? meta.get(key) : values.get(key.join())),
          getAllKeys: ([url]) => request(chunks.get(url)),
          put: (bytes, key) => {
            if (db.full) throw new DOMException('Storage full', 'QuotaExceededError')
            values.set(key.join(), bytes)
            chunks.get(key[0]).push(key)
            chunks.get(key[0]).sort((a, b) => a[1] - b[1])
            return request(key)
          },
        }),
      }
      setImmediate(() => tx.oncomplete?.())
      return tx
    },
  }
  const stubs = {
    location: { origin: 'https://example.test' },
    indexedDB: {
      databases: () => [{ name: 'gguf-cache-v1' }, { name: 'safetensors-cache-v1' }],
      open: () => request(db),
    },
    IDBKeyRange: { bound: (lower) => lower },
    caches: { has: () => true, open: () => ({
      keys: () => [...files.keys()].map((url) => ({ url })),
      put: (url, response) => files.set(url, response),
      delete: (url) => files.delete(url),
      match: (url) => files.get(url)?.clone(),
    }) },
  }
  for (const [key, value] of Object.entries(stubs)) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key)
    Object.defineProperty(globalThis, key, { configurable: true, value })
    t.after(() => old ? Object.defineProperty(globalThis, key, old) : delete globalThis[key])
  }
  return { weights, configs, files, meta, chunks, values, db }
}

test('a successful mixed run must retain old and newly requested ranges before stamping', async (t) => {
  const { weights, chunks } = mediaStorage(t, 'wan')
  const [gguf, safe] = weights
  const reads = await beginMediaCache('wan')
  const redirect = 'https://cdn.hf.co/model?temporary'
  const fetch = mediaFetch('wan', new AbortController().signal,
    async () => ({ status: 206, redirected: true, url: redirect }), reads)
  const get = (url, Range) => fetch(url, { headers: { Range } })
  await get(safe, 'bytes=8-11') // Safetensors header continuation
  await get(gguf, 'bytes=0-63') // GGUF probe overlaps a real tensor
  await get(redirect, 'bytes=30-39')
  const stamp = async () => {
    await recordMediaCache('wan', reads)
    return (await readMediaCache('wan')).cached
  }
  assert.equal(await stamp(), false) // New tensor write dropped
  chunks.get(gguf).push([gguf, 30, 39])
  assert.equal(await stamp(), false) // Missing one byte
  chunks.get(gguf).push([gguf, 39, 40])
  assert.equal(await stamp(), true) // Sparse, fully retained
  await get(redirect, 'bytes=50-55')
  assert.equal(await stamp(), false) // A previous receipt cannot hide a new failed write
  chunks.get(gguf).push([gguf, 50, 56])
  assert.equal(await stamp(), true)
  chunks.get(safe)[0][1]++
  assert.equal(await stamp(), false) // Preexisting cached tensor was evicted
})

test('a GGUF header fetched in pieces is stored in metadata, but overlapping tensors still need their own chunks', async (t) => {
  const { weights, chunks, meta } = mediaStorage(t, 'wan')
  const [url] = weights
  const header = new Uint8Array(6_553_600)
  meta.set(url, { size: 3_055_097_696, headerBytes: header })
  chunks.set(url, [])
  const reads = await beginMediaCache('wan')
  const fetch = mediaFetch('wan', new AbortController().signal, async () => new Response(null, { status: 206 }), reads)
  for (const range of ['0-4194303', '4194304-5242879', '5242880-6553599', '6367072-6367103'])
    await fetch(url, { headers: { range: 'bytes=' + range } })
  const stamp = async () => {
    await recordMediaCache('wan', reads)
    return (await readMediaCache('wan')).cached
  }
  chunks.set(url, [[url, 6_367_072, 6_367_104]])
  assert.equal(await stamp(), true)
  chunks.get(url)[0][2]--
  assert.equal(await stamp(), false)
  chunks.get(url)[0][2]++
  meta.get(url).headerBytes = header.subarray(0, 5_242_880)
  assert.equal(await stamp(), false)
})

test('repair old ACE cache with only the direct BF16 reads and reuse on restart', async (t) => {
  const { weights, configs, files, meta, chunks, values, db } = mediaStorage(t, 'ace')
  const [text, condition, , transformer] = weights
  const ranges = [
    [text, 29624944, 29626992],
    [condition, 809599576, 811519576, 'silence_latent'],
    [transformer, 3162063944, 3164030024, 'proj_in_conv.weight'],
    [transformer, 3164030024, 3164030152, 'proj_out_conv.bias'],
    [transformer, 3164030152, 3164685512, 'proj_out_conv.weight'],
  ]
  for (const [url, start, end, name] of ranges) {
    const info = meta.get(url)
    info.size = end + 4096
    if (name) info.header[name] = { dtype: 'BF16', data_offsets: [start - 12, end - 12] }
    else info.header['embed_tokens.weight'] = {
      dtype: 'BF16', shape: [3, 1024], data_offsets: [start - 12, start - 12 + 3 * 2048],
    }
  }
  const parts = weights.map((url) => ({ url, size: meta.get(url).size, spans: [[12, 20]] }))
  const old = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify({ configs, parts })))
  files.set('https://example.test/.modiff-media-cache/preview-1/ace', new Response(old))
  assert.equal((await readMediaCache('ace')).status, 'Partial download')
  const reads = await beginMediaCache('ace')
  const redirect = 'https://cdn.hf.co/temporary'
  const network = async (url, opts) => {
    const [start, last] = opts.headers.get('range').slice(6).split('-').map(Number)
    const size = meta.get(url === redirect ? transformer : url).size
    const result = new Response(new Uint8Array(last - start + 1).fill(7), {
      status: 206, headers: { 'Content-Range': 'bytes ' + start + '-' + last + '/' + size },
    })
    if (url === transformer) Object.defineProperties(result, {
      redirected: { value: true }, url: { value: redirect },
    })
    return result
  }
  const get = (fetch, [url, start, end]) => fetch(url, { headers: { Range: 'bytes=' + start + '-' + (end - 1) } })
  const repair = mediaFetch('ace', new AbortController().signal, network, reads)
  for (const [i, [url, start, end]] of ranges.entries()) {
    const response = await get(repair, [i > 2 ? redirect : url, start, end])
    assert.equal((await response.arrayBuffer()).byteLength, end - start)
    assert.equal(values.get([url, start, end].join()).byteLength, end - start)
    assert.deepEqual(chunks.get(url)[0], [url, 12, 20])
  }
  await recordMediaCache('ace', reads)
  assert.equal((await readMediaCache('ace')).cached, true)
  const warm = mediaFetch('ace', new AbortController().signal, () => assert.fail('unexpected network'))
  for (const range of ranges) {
    const result = await get(warm, range)
    assert.equal(result.status, 206)
    assert.equal(new Uint8Array(await result.arrayBuffer())[0], 7)
  }
  const extra = [text, 29626992, 29629040]
  const malformed = mediaFetch('ace', new AbortController().signal, async () => new Response('bad', { status: 206 }))
  await assert.rejects(get(malformed, extra), /byte range/)
  await get(repair, [text, extra[1] + 1, extra[2] + 1])
  db.full = true
  assert.equal((await get(repair, extra)).status, 206)
  assert.equal(values.size, ranges.length)
  await recordMediaCache('ace', reads)
  assert.equal((await readMediaCache('ace')).cached, false)
})

test('media input validation, cancellation, worker isolation and GPU failure', async (t) => {
  const jobs = []
  const original = globalThis.Worker
  globalThis.Worker = class {
    constructor(url, opts) {
      assert(url.pathname.endsWith('/media.worker.ts'))
      assert.equal(opts.type, 'module')
      jobs.push(this)
    }
    postMessage(value) {
      this.value = value
    }
    terminate() {
      this.closed = true
    }
  }
  t.after(async () => {
    await disposeMedia()
    if (original) globalThis.Worker = original
    else delete globalThis.Worker
  })
  for (const bad of [
    { seed: -1 },
    { task: 'constructor' },
    { prompt: '' },
    { width: 127 },
    { width: 256, height: 144, frames: 9 },
    { steps: 8 },
    { steps: 9 },
    { frames: 8 },
    { fastPreview: 1 },
    { fastPreview: 'true' },
    { fastPreview: { threshold: 1 } },
    { task: 'text_to_audio', fastPreview: true },
    { task: 'text_to_audio', duration: 0 },
    { task: 'edit_image', images: [] },
    { task: 'multi_image_reference_edit', images: [png] },
    { task: 'edit_image', images: [new Blob(['text'])] },
  ])
    assert.throws(() => validateMedia({ ...input, ...bad }))
  await assert.rejects(runMedia({ ...input, steps: 8 }), /30 steps/)
  for (const [task, images] of [
    ['edit_image', [png]],
    ['multi_image_reference_edit', [png, png]],
    ['text_to_audio', undefined],
  ])
    validateMedia({ ...input, task, images })
  assert.equal(jobs.length, 0)
  validateMedia({ ...input, fastPreview: true })
  validateMedia({ ...input, steps: 30, width: 512, height: 288, frames: 17 })
  const controller = new AbortController()
  const first = runMedia({ ...input, signal: controller.signal })
  assert.deepEqual(jobs[0].value, input)
  await assert.rejects(clearMediaCache('ace'), /finish/)
  await assert.rejects(runMedia(input), /finish/)
  controller.abort()
  await assert.rejects(first, { name: 'AbortError' })
  assert(jobs[0].closed)
  const second = runMedia(input)
  jobs[1].onmessage({ data: { error: 'Device lost', gpu: true } })
  await assert.rejects(second, GpuFailure)
  const third = runMedia(input)
  jobs[2].onmessage({ data: { result: png } })
  await assert.rejects(third, /invalid/)
  const final = runMedia({ ...input, fastPreview: true })
  assert.deepEqual(jobs[3].value, { ...input, fastPreview: true })
  const video = new Blob(['movie'], { type: 'video/mp4' })
  jobs[3].onmessage({ data: { result: video } })
  assert.equal(await final, video)
  assert(jobs.every((job) => job.closed))
})
