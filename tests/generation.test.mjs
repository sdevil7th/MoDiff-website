/* global AbortController, AbortSignal, Blob, queueMicrotask */
import { setImmediate } from 'node:timers'
import { test, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { MODEL, checkDevice, clearModelCache, dispose, generate } from '../src/generation/index.ts'
import { createModelFetch } from '../src/generation/model-fetch.ts'
import { GpuFailure, renderFailure, requireCompute } from '../src/generation/device.ts'

// Unit tests exercise the worker boundary without a network connection or a GPU.
// scripts/benchmark.mjs --live exercises the real library in Chrome.
const job = { prompt: 'A small green cup', seed: 5 }
const workers = []
const originals = new Map()
function replace(key, value) {
  if (!originals.has(key)) originals.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
  Object.defineProperty(globalThis, key, { configurable: true, value })
}
class FakeWorker {
  commands = []
  closed = false
  constructor(url, options) {
    assert.equal(options.type, 'module')
    assert(url.pathname.endsWith('/runtime.worker.ts'))
    workers.push(this)
  }
  postMessage(command) {
    assert(!this.closed)
    this.commands.push(command)
    if (command.type === 'stop') queueMicrotask(() => this.reply({ type: 'stopped' }))
  }
  reply(data) {
    this.onmessage({ data })
  }
  terminate() {
    this.closed = true
  }
}
beforeEach(() => {
  workers.length = 0
  replace('Worker', FakeWorker)
})
afterEach(async () => {
  await dispose()
  for (const [key, descriptor] of originals) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor)
    else delete globalThis[key]
  }
  originals.clear()
})

test('network-free checks reject insecure contexts, unavailable adapters and software fallback', async () => {
  replace('isSecureContext', false)
  assert.equal((await checkDevice()).ok, false)
  replace('isSecureContext', true)
  const device = (adapter) => replace('navigator', { gpu: { requestAdapter: async () => adapter } })
  device(null)
  assert.equal((await checkDevice()).ok, false)
  device({ info: { isFallbackAdapter: true } })
  assert.equal((await checkDevice()).ok, false)
  device({ info: { isFallbackAdapter: false } })
  assert.equal((await checkDevice()).ok, true)
  assert.equal(workers.length, 0)
})

test('avoid the GPU reset observed on Linux Chromium 149 with AMD RDNA 3', async () => {
  replace('isSecureContext', true)
  const check = (userAgent, vendor = 'amd', architecture = 'rdna-3') => {
    const gpu = { requestAdapter: async () => ({ info: { vendor, architecture } }) }
    replace('navigator', { userAgent, gpu })
    return checkDevice()
  }
  const blocked = await check('X11 Linux x86_64 HeadlessChrome/149.0.0.0')
  assert.equal(blocked.ok, false)
  assert.match(blocked.reason, /GPU reset/)
  assert.equal((await check('Windows Chrome/149.0.0.0')).ok, true)
  assert.equal((await check('Linux Chrome/150.0.0.0')).ok, true)
  assert.equal((await check('Linux Chrome/149.0.0.0', 'nvidia', 'ada')).ok, true)
  assert.equal((await check('Linux Chrome/149.0.0.0', 'amd', 'rdna-2')).ok, true)
})

test('Linux Chrome 159 rejects the compatibility-only adapter before compute, even with blank GPU identity', async () => {
  replace('isSecureContext', true)
  const requests = []
  let devices = 0
  const setup = (platform, vendor = '', features = [], version = 159) => {
    replace('navigator', {
      userAgent: 'Mozilla/5.0 (' + platform + ') Chrome/' + version + '.0.0.0 Safari/537.36',
      gpu: {
        async requestAdapter(options) {
          requests.push(options)
          return {
            info: { vendor, architecture: '', isFallbackAdapter: false },
            features: new Set(features),
            limits: {},
            requestDevice() {
              devices++
              throw Error('unexpected device request')
            },
          }
        },
      },
    })
  }
  const linux = 'X11; Linux x86_64'
  setup(linux)
  const passive = await checkDevice()
  assert.equal(passive.ok, false)
  assert.match(passive.reason, /GPU reset/)
  assert.deepEqual(await checkDevice({ compute: true }), passive)
  await assert.rejects(requireCompute(), GpuFailure)
  assert.equal(devices, 0)
  assert.deepEqual(requests, Array(3).fill({ powerPreference: 'high-performance' }))
  setup(linux, 'amd')
  assert.equal((await checkDevice()).ok, false)
  // A core adapter without shader-f16 can run the f32 path.
  for (const vendor of ['', 'amd', 'nvidia', 'intel']) {
    setup(linux, vendor, ['core-features-and-limits'])
    assert.equal((await checkDevice()).ok, true)
  }
  for (const platform of ['Windows NT 10.0', 'Macintosh', 'Linux; Android 15']) {
    setup(platform)
    assert.equal((await checkDevice()).ok, true)
  }
  setup(linux, 'nvidia')
  assert.equal((await checkDevice()).ok, true)
  setup(linux, 'amd', [], 150)
  assert.equal((await checkDevice()).ok, true)
})

test('stock Linux Chrome with no adapter gives a safe fallback and never probes another backend', async () => {
  replace('isSecureContext', true)
  const requests = []
  replace('navigator', {
    userAgent: 'X11 Linux x86_64 Chrome/159.0.0.0',
    gpu: {
      async requestAdapter(options) {
        requests.push(options)
        return null
      },
    },
  })
  const status = await checkDevice()
  assert.equal(status.ok, false)
  assert.match(status.reason, /CPU tools/)
  assert.match(status.reason, /default/i)
  assert.doesNotMatch(status.reason, /GPU reset/)
  assert.deepEqual(requests, [{ powerPreference: 'high-performance' }])
})

test('active compute failure cannot appear ready and passive discovery never opens a device', async () => {
  replace('isSecureContext', true)
  let attempts = 0
  replace('navigator', {
    gpu: {
      requestAdapter: async () => ({
        info: { isFallbackAdapter: false },
        limits: {},
        features: new Set(),
        async requestDevice() {
          attempts++
          throw Error('denied')
        },
      }),
    },
  })
  assert.equal((await checkDevice()).ok, true)
  assert.equal(attempts, 0)
  assert.equal((await checkDevice({ compute: true })).ok, false)
  assert.equal(attempts, 1)
})

test('prevent dispatch on the known Linux failure, software adapters and missing permission', async () => {
  replace('isSecureContext', true)
  let dispatches = 0
  for (const info of [{ vendor: 'amd', architecture: 'rdna-3' }, { isFallbackAdapter: true }, null]) {
    replace('navigator', {
      userAgent: 'X11 Linux Chrome/149.0.0.0',
      gpu: {
        requestAdapter: async () => {
          if (!info) throw Error('denied')
          return {
            info,
            features: new Set(),
            limits: {},
            requestDevice: () => {
              dispatches++
            },
          }
        },
      },
    })
    assert.equal((await checkDevice({ compute: true })).ok, false)
  }
  assert.equal(dispatches, 0)
})

test('GPU probe verifies the bytes and releases the device after success, wrong output, loss and timeout', async (t) => {
  replace('isSecureContext', true)
  replace('GPUBufferUsage', { STORAGE: 128, COPY_SRC: 4, MAP_READ: 1, COPY_DST: 8 })
  replace('GPUMapMode', { READ: 1 })
  t.mock.timers.enable({ apis: ['setTimeout'] })
  for (const kind of ['good', 'bad', 'lost', 'timeout']) {
    let closed = 0,
      dispatched = false
    const features = new Set(kind === 'good' ? ['shader-f16'] : [])
    const never = new Promise(() => {})
    const device = {
      features,
      destroy() {
        closed++
      },
      lost: kind === 'lost' ? Promise.resolve({ reason: 'unknown' }) : never,
      createShaderModule({ code }) {
        assert.equal(code.includes('enable f16;'), features.has('shader-f16'))
      },
      async createComputePipelineAsync() {
        if (kind === 'lost') return never
        return { getBindGroupLayout() {} }
      },
      createBuffer() {
        return {
          async mapAsync() {
            if (kind === 'timeout') return never
          },
          getMappedRange() {
            return new Uint32Array([7, 8, 11, kind === 'bad' ? 15 : 16]).buffer
          },
          destroy() {},
          unmap() {},
        }
      },
      createCommandEncoder() {
        return {
          beginComputePass() {
            return {
              setPipeline() {},
              setBindGroup() {},
              dispatchWorkgroups(n) {
                assert.equal(n, 1)
                dispatched = true
              },
              end() {},
            }
          },
          copyBufferToBuffer() {},
          finish() {},
        }
      },
      queue: { submit() {} },
      createBindGroup() {},
    }
    replace('navigator', {
      gpu: {
        requestAdapter: async (options) => {
          assert.equal(options.powerPreference, 'high-performance')
          return {
            info: {},
            features,
            limits: { maxBufferSize: 100 },
            requestDevice: async (options) => {
              assert.deepEqual(options.requiredFeatures, [...features])
              assert.equal(options.requiredLimits.maxBufferSize, 100)
              return device
            },
          }
        },
      },
    })
    const checking = checkDevice({ compute: true })
    if (kind === 'timeout') {
      await new Promise((resolve) => setImmediate(resolve))
      t.mock.timers.tick(12000)
    }
    const result = await checking
    assert.equal(result.ok, kind === 'good')
    assert.equal(closed, 1)
    assert.equal(dispatched, kind !== 'lost')
    if (kind === 'lost') assert.match(result.reason, /GPU connection lost/)
    if (kind === 'bad') assert.match(result.reason, /incorrect results/)
    if (kind === 'timeout') assert.match(result.reason, /did not respond/)
  }
})

test('device loss is a distinct failure, signed URLs are private and the failed worker is terminated', async () => {
  const failure = renderFailure(Error('run(): the context lost its device (VK_ERROR_DEVICE_LOST)'), 'denoising')
  assert.equal(failure.gpu, true)
  assert.match(failure.message, /connection lost during denoising/)
  const network = renderFailure(Error('fetch failed https://private.hf.co?token=secret'), 'loading')
  assert.equal(network.gpu, false)
  assert(!network.message.includes('secret'))
  const pending = generate(job)
  workers[0].reply({ type: 'error', ...failure })
  await assert.rejects(pending, GpuFailure)
  assert.equal(workers[0].closed, true)
  const crash = generate(job)
  workers[1].onerror({ message: 'DXGI_ERROR_DEVICE_REMOVED' })
  await assert.rejects(crash, GpuFailure)
  assert.equal(workers[1].closed, true)
})

test('explicit size survives worker handoff and other dimensions never start a new worker', async () => {
  for (const size of [512, 768, 1024]) {
    const result = generate({ ...job, size })
    assert.equal(workers[0].commands.at(-1).size, size)
    workers[0].reply({ type: 'result', image: new Blob() })
    await result
  }
  await dispose()
  for (const size of [0, 999, 1025, '512', NaN]) await assert.rejects(generate({ ...job, size }), /size/)
  assert.equal(workers.length, 1)
})

test('allow only the pinned model and signed redirects observed in the same session', async () => {
  const root = 'https://huggingface.co/' + MODEL.id + '/resolve/' + MODEL.revision + '/'
  const path = 'text_encoder-mlx-4bit/model.safetensors'
  const cdn = 'https://us.aws.cdn.hf.co/model?signature=example'
  const controller = new AbortController()
  const request = createModelFetch(controller.signal)
  const urls = []
  replace('fetch', async (url, init) => {
    assert.equal(init.credentials, 'omit')
    assert.equal(init.referrerPolicy, 'no-referrer')
    urls.push(url.href)
    return { redirected: url.href !== cdn, url: cdn, status: 206 }
  })
  await assert.rejects(request(cdn), /reviewed checkpoint/)
  await assert.rejects(request(root.replace(MODEL.revision, 'main') + path), /reviewed checkpoint/)
  await assert.rejects(request(root + path, { method: 'POST' }), /reviewed checkpoint/)
  await request(root + path)
  await request(cdn, { headers: { Range: 'bytes=8-15' } })
  await assert.rejects(createModelFetch(controller.signal)(cdn), /reviewed checkpoint/)
  controller.abort()
  await assert.rejects(request(cdn), { name: 'AbortError' })
  assert.deepEqual(urls, [root + path, cdn])
})

test('reject unrelated delivery origins and do not expose their signed URLs', async () => {
  const request = createModelFetch(new AbortController().signal)
  replace('fetch', async () => ({
    redirected: true,
    url: 'https://hf.co.elsewhere.example/test?signature=example',
    status: 206,
  }))
  await assert.rejects(
    request('https://huggingface.co/' + MODEL.id + '/resolve/' + MODEL.revision + '/model_index.json'),
    { message: 'An unexpected model delivery host was returned.' },
  )
})

test('refuse invalid inputs or earlier cancellation before loading a worker', async () => {
  assert.match(MODEL.revision, /^[a-f0-9]{40}$/)
  assert(Object.isFrozen(MODEL))
  for (const seed of [NaN, 1.5, -1, 2 ** 32]) await assert.rejects(generate({ ...job, seed }), /Seed/)
  for (const prompt of ['  ', 'x'.repeat(4097)]) await assert.rejects(generate({ ...job, prompt }), /prompt/)
  await assert.rejects(generate({ ...job, signal: AbortSignal.abort() }), { name: 'AbortError' })
  assert.equal(workers.length, 0)
})

test('serialize requests, report progress, reuse the resident worker and release it once', async () => {
  const events = []
  const image = new Blob(['unit'], { type: 'image/png' })
  const first = generate({ ...job, onProgress: (p) => events.push(p), model: 'ignored' })
  const [worker] = workers
  assert.deepEqual(worker.commands, [{ ...job, type: 'run' }])
  await assert.rejects(generate(job), /Please wait/)
  const progress = { stage: 'loading', label: 'Loading model', fraction: 0.4 }
  worker.reply({ type: 'progress', progress })
  worker.reply({ type: 'result', image })
  assert.equal(await first, image)
  const next = generate({ ...job, seed: 0xffffffff })
  worker.reply({ type: 'progress', progress })
  worker.reply({ type: 'result', image })
  await next
  assert.deepEqual(events, [progress])
  assert.equal(workers.length, 1)
  await Promise.all([dispose(), dispose()])
  assert.equal(worker.closed, true)
  assert.deepEqual(
    worker.commands.map((c) => c.type),
    ['run', 'run', 'stop'],
  )
})

test('cancellation, a late result and device failure cannot corrupt a retry', async () => {
  const controller = new AbortController()
  const pending = generate({ ...job, signal: controller.signal })
  controller.abort()
  await assert.rejects(pending, { name: 'AbortError' })
  await dispose()
  const retry = generate(job)
  workers[0].reply({ type: 'result', image: new Blob() })
  workers[1].reply({ type: 'error', message: 'device lost' })
  await assert.rejects(retry, /device lost/)
  assert(workers[1].closed)
  const final = generate(job)
  workers[2].onerror({ message: 'blocked import' })
  await assert.rejects(final, /blocked import/)
  assert(workers[2].closed)
})

test('remove only the pinned model cache after releasing every active handle', async () => {
  const removed = []
  const pending = generate(job)
  const rejected = assert.rejects(pending, { name: 'AbortError' })
  replace('indexedDB', {
    deleteDatabase(name) {
      assert(workers[0].closed)
      removed.push(['db', name])
      const request = {}
      queueMicrotask(() => request.onsuccess())
      return request
    },
  })
  replace('caches', {
    async delete(name) {
      removed.push(['cache', name])
    },
  })
  const cleaning = clearModelCache()
  await assert.rejects(generate(job), /Please wait/)
  await cleaning
  await rejected
  assert.deepEqual(removed, [
    ['db', 'bonsai-image-v1'],
    ['cache', 'bonsai-image-v1'],
  ])
  replace('indexedDB', {
    deleteDatabase() {
      const request = {}
      queueMicrotask(() => request.onblocked())
      return request
    },
  })
  await assert.rejects(clearModelCache(), /other Playground tabs/)
})
