import assert from 'node:assert/strict'
import { test } from 'node:test'
import { UPSCALE_MODEL as model, runUpscale, clearUpscaleCache, disposeUpscale } from '../src/upscale/index.ts'
import { bounds, weights, vae, baseRoot } from '../src/upscale/protocol.ts'
import { guardedFetch } from '../src/upscale/request.ts'

test('pinned ImageSR sources and finite output size limits', () => {
  assert.match(model.revision, /^[a-f0-9]{40}$/)
  assert.match(model.baseRevision, /^[a-f0-9]{40}$/)
  assert.equal(weights, 'https://huggingface.co/' + model.id + '/resolve/' + model.revision + '/' + model.file)
  assert.equal(
    vae,
    'https://huggingface.co/' +
      model.base +
      '/resolve/' +
      model.baseRevision +
      '/vae/diffusion_pytorch_model.safetensors',
  )
  assert.deepEqual(bounds(256, 256, 2), { width: 512, height: 512 })
  assert.deepEqual(bounds(512, 128, 4), { width: 2048, height: 512 })
  assert.deepEqual(bounds(1024, 128, 1), { width: 1024, height: 128 })
  for (const input of [
    [63, 256, 2],
    [1025, 256, 1],
    [513, 512, 4],
    [200, 300, 3],
    [NaN, 256, 2],
    [64, Infinity, 1],
  ])
    assert.throws(() => bounds(...input))
})

test('upscale fetch limits weights, configuration, kernels and observed redirects to one job', async () => {
  let count = 0
  const signed = 'https://model.hf.co/download?token=private'
  const signal = new AbortController()
  const fetch = guardedFetch(signal.signal, async (url, request) => {
    count++
    assert.equal(request.credentials, 'omit')
    assert.equal(request.referrerPolicy, 'no-referrer')
    assert.equal(request.signal, signal.signal)
    return url === weights ? { redirected: true, url: signed } : new Response()
  })
  const kernel =
    'https://huggingface.co/kernels/webgpu-kernels/ai.onnx.Add/resolve/5bc559b14fd615111978b4ef3066764a44e1ecc5/metadata.json'
  for (const url of [
    signed,
    weights.replace(model.revision, 'main'),
    weights + '?prompt=x',
    baseRoot + '/model.py',
    kernel.replace('webgpu-kernels', 'untrusted'),
    kernel + '#hash',
    kernel.replace(/[a-f0-9]{40}/, 'main'),
    vae.replace('huggingface.co', 'example.invalid'),
  ]) {
    await assert.rejects(fetch(url), /blocked/)
  }
  await assert.rejects(fetch(vae, { method: 'POST' }), /blocked/)
  await assert.rejects(fetch(new Request(vae, { method: 'PUT' })), /blocked/)
  assert.equal(count, 0)
  for (const url of [weights, signed, kernel, vae, baseRoot + '/transformer/config.json']) await fetch(url)
  assert.equal(count, 5)
  const untrusted = guardedFetch(signal.signal, async () => ({
    redirected: true,
    url: 'https://hf.co.example.invalid?token=private',
  }))
  await assert.rejects(untrusted(vae), /^Error: Unexpected host\.$/)
  signal.abort()
  await assert.rejects(fetch(signed), { name: 'AbortError' })
  assert.equal(count, 5)
})

test('local validation, progress, one worker per run, cancellation, retry and release', async () => {
  const jobs = []
  const image = new Blob(['test'], { type: 'image/png' })
  const args = { image, factor: 2 }
  const previous = globalThis.Worker
  globalThis.Worker = class {
    constructor(url, options) {
      assert(url.pathname.endsWith('/upscale.worker.ts'))
      assert.equal(options.type, 'module')
      jobs.push(this)
    }
    postMessage(payload) {
      this.payload = payload
    }
    terminate() {
      this.closed = true
    }
  }
  try {
    for (const data of [
      { image: new Blob([]) },
      { image: new Blob(['x'], { type: 'image/svg+xml' }) },
      { factor: 5 },
      { creativity: 0.1 },
      { creativity: 9 },
      { creativity: -1 },
    ]) {
      await assert.rejects(runUpscale({ ...args, ...data }))
    }
    await assert.rejects(runUpscale({ ...args, signal: AbortSignal.abort() }), { name: 'AbortError' })
    assert.equal(jobs.length, 0)
    const states = []
    const signal = new AbortController()
    const first = runUpscale({ ...args, signal: signal.signal, onProgress: ({ label }) => states.push(label) })
    assert.deepEqual(jobs[0].payload, { ...args, creativity: 4 })
    await assert.rejects(runUpscale(args), /active/)
    await assert.rejects(clearUpscaleCache(), /finish/)
    jobs[0].onmessage({ data: { progress: { label: 'Loading' } } })
    signal.abort()
    await assert.rejects(first, { name: 'AbortError' })
    assert(jobs[0].closed)
    const second = runUpscale(args)
    jobs[0].onmessage({ data: { progress: { label: 'Late' } } })
    assert.deepEqual(states, ['Loading'])
    jobs[1].onmessage({ data: { error: 'Could not load.' } })
    await assert.rejects(second, /load/)
    assert(jobs[1].closed)
    const third = runUpscale(args)
    const result = { image, width: 512, height: 512 }
    jobs[2].onmessage({ data: { result } })
    assert.deepEqual(await third, result)
    assert(jobs[2].closed)
    const fourth = runUpscale(args)
    await disposeUpscale()
    await assert.rejects(fourth, { name: 'AbortError' })
    assert(jobs[3].closed)
  } finally {
    await disposeUpscale()
    if (previous) globalThis.Worker = previous
    else delete globalThis.Worker
  }
})
