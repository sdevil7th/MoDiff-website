import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import { checkpointFetch } from '../src/assist/checkpoint.ts'
import { ASSIST_MODELS, AssistError, cachedFiles, cacheName } from '../src/assist/protocol.ts'

const model = ASSIST_MODELS.depth
const root = 'https://huggingface.co/' + model.id + '/resolve/' + model.revision + '/'
const file = 'onnx/model_quantized.onnx'
const weight = root + file
const config = '{\r\n  "model_type": "depth_anything"\r\n}'
const size = 4 * 1024 * 1024
const chunk = weight + '?modiff-part=0'
const bytes = new Uint8Array(size + 600).fill(7)
bytes.fill(11, size)
const digest = (data) => createHash('sha256').update(new Uint8Array(data)).digest('hex')
const hash = digest(bytes)

function setup(t, network) {
  const files = new Map()
  const activity = []
  const progress = []
  const cache = {
    match: async (url) => {
      const item = files.get(String(url))
      return item && new Response(item.body, { headers: item.headers })
    },
    put: async (url, response) =>
      files.set(String(url), { headers: response.headers, body: await response.arrayBuffer() }),
    delete: async (url) => files.delete(String(url)),
    keys: async () => [...files.keys()].map((url) => new Request(url)),
  }
  // Synthetic ONNX bytes exercise the original fixed-size and SHA-256 checks.
  const previous = model.sha256[file]
  model.sha256[file] = hash
  t.after(() => {
    model.sha256[file] = previous
  })
  for (const [name, value] of Object.entries({
    caches: {
      open: async (name) => {
        assert.equal(name, cacheName('depth'))
        return cache
      },
    },
    fetch: async (url, init) => {
      assert.equal(init.credentials, 'omit')
      assert.equal(init.referrerPolicy, 'no-referrer')
      if (url.href === root + 'config.json') return new Response(config)
      assert.equal(url.href, weight)
      activity.push(new Headers(init.headers).get('Range'))
      return network(activity.length, init)
    },
  })) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, name)
    Object.defineProperty(globalThis, name, { value, configurable: true })
    t.after(() => {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor)
      else delete globalThis[name]
    })
  }
  return {
    files,
    cache,
    activity,
    progress,
    worker: () => checkpointFetch('depth', (p) => progress.push(p.label)),
  }
}

function interrupted(error) {
  let sent = false
  return new Response(
    new ReadableStream({
      pull(controller) {
        if (sent) controller.error(error)
        else controller.enqueue(bytes.slice(0, size + 32))
        sent = true
      },
    }),
  )
}
const cancelled = () => interrupted(new DOMException('Stopped', 'AbortError'))
const remaining = () =>
  new Response(bytes.slice(size), {
    status: 206,
    headers: { 'Content-Range': 'bytes ' + size + '-' + (bytes.length - 1) + '/' + bytes.length },
  })

test('a stopped ONNX stream resumes only its suffix in another worker before a full digest check', async (t) => {
  const { files, activity, worker } = setup(t, (n) => (n === 1 ? cancelled() : remaining()))
  const first = worker()
  assert.equal(await (await first(root + 'config.json')).text(), config)
  await assert.rejects(first(weight), { name: 'AbortError' })
  assert.equal(files.get(chunk)?.body.byteLength, size)
  assert(!files.has(weight))
  assert.equal(cachedFiles('depth', [...files.keys(), root + 'preprocessor_config.json']), 'Partial download')
  assert.equal(digest(await (await worker()(weight)).arrayBuffer()), hash)
  assert(!files.has(chunk))
  assert(files.has(root + 'config.json'))
  assert.equal(digest(await (await worker()(weight)).arrayBuffer()), hash)
  assert.deepEqual(activity, [null, 'bytes=' + size + '-'])
})

test('a mid-body network failure retries from the most recent complete part', async (t) => {
  const { activity, worker } = setup(t, (n) => (n === 1 ? interrupted(new TypeError('network')) : remaining()))
  assert.equal(digest(await (await worker()(weight)).arrayBuffer()), hash)
  assert.deepEqual(activity, [null, 'bytes=' + size + '-'])
})

test('an ignored range replaces the prefix and a mismatched range cannot poison the cache', async (t) => {
  const { worker, files, activity } = setup(t, (n) => {
    if (n === 1) return cancelled()
    if (n === 2)
      return new Response(bytes.slice(size), { status: 206, headers: { 'Content-Range': 'bytes 0-599/600' } })
    return new Response(bytes)
  })
  await assert.rejects(worker()(weight), { name: 'AbortError' })
  await assert.rejects(worker()(weight), /range/)
  assert(files.has(chunk) && !files.has(weight))
  assert.equal(digest(await (await worker()(weight)).arrayBuffer()), hash)
  assert.deepEqual(activity, [null, 'bytes=' + size + '-', 'bytes=' + size + '-'])
})

test('invalid resumed data fails closed, preserving other completed files', async (t) => {
  const { worker, files } = setup(t, (n) =>
    n === 1 ? cancelled() : new Response(new Uint8Array(600), { status: 206 }),
  )
  await worker()(root + 'config.json')
  await assert.rejects(worker()(weight), { name: 'AbortError' })
  await assert.rejects(worker()(weight), /integrity/)
  assert.deepEqual([...files.keys()], [root + 'config.json'])
})

test('download failure has a bounded retry count and never exposes remote text', async (t) => {
  const { worker, activity } = setup(t, () => new Response('token=secret', { status: 503 }))
  await assert.rejects(
    worker()(weight),
    (e) => e instanceof AssistError && /Download interrupted/.test(e.message) && !e.message.includes('secret'),
  )
  assert.equal(activity.length, 3)
})

test('an early EOF with a declared length reuses the saved prefix on retry', async (t) => {
  const { worker, activity } = setup(t, (n) =>
    n === 1
      ? new Response(bytes.slice(0, size + 1), { headers: { 'Content-Length': String(bytes.length) } })
      : remaining(),
  )
  assert.equal(digest(await (await worker()(weight)).arrayBuffer()), hash)
  assert.deepEqual(activity, [null, 'bytes=' + size + '-'])
})

test('an unsatisfiable prefix is dropped so the next explicit retry can make progress', async (t) => {
  const { worker, files, activity } = setup(t, (n) => {
    if (n === 1) return cancelled()
    if (n === 2) return new Response(null, { status: 416 })
    return new Response(bytes)
  })
  await assert.rejects(worker()(weight), { name: 'AbortError' })
  await assert.rejects(worker()(weight), /range/)
  assert(!files.has(chunk))
  assert.equal(digest(await (await worker()(weight)).arrayBuffer()), hash)
  assert.deepEqual(activity, [null, 'bytes=' + size + '-', null])
})

test('corrupt local part bytes are discarded before the resume request', async (t) => {
  const { worker, files, activity } = setup(t, (n) => (n === 1 ? cancelled() : new Response(bytes)))
  await assert.rejects(worker()(weight), { name: 'AbortError' })
  new Uint8Array(files.get(chunk).body)[0] = 222
  assert.equal(digest(await (await worker()(weight)).arrayBuffer()), hash)
  assert.deepEqual(activity, [null, null])
})

test('cancellation before a retry never issues another request', async (t) => {
  const signal = new AbortController()
  const { worker, activity } = setup(t, () => {
    signal.abort()
    throw new TypeError('network')
  })
  await assert.rejects(worker()(weight, { signal: signal.signal }), { name: 'AbortError' })
  assert.equal(activity.length, 1)
})

test('storage denial is reported separately and never retries the network for a verified file', async (t) => {
  const { worker, cache, activity, progress, files } = setup(t, () => new Response(bytes))
  cache.put = async () => {
    throw new DOMException('token=secret', 'QuotaExceededError')
  }
  assert.equal(digest(await (await worker()(weight)).arrayBuffer()), hash)
  assert.equal(files.size, 0)
  assert.equal(activity.length, 1)
  assert(progress.some((msg) => /storage/i.test(msg)) && progress.every((msg) => !msg.includes('secret')))
})
