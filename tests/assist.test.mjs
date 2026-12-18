import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'
import { ASSIST_MODELS, runAssist, disposeAssist, clearAssistCache } from '../src/assist/index.ts'
import { cacheName, cachedFiles, tidyDraft } from '../src/assist/protocol.ts'
import { checkpointFetch } from '../src/assist/checkpoint.ts'
import { annotations, combineMask } from '../src/assist/vision.ts'
import packages from '../package-lock.json' with { type: 'json' }

const undos = []
function replace(name, value) {
  const prior = Object.getOwnPropertyDescriptor(globalThis, name)
  Object.defineProperty(globalThis, name, { configurable: true, value })
  undos.push(() => {
    if (prior) Object.defineProperty(globalThis, name, prior)
    else delete globalThis[name]
  })
}
const workers = []
class WorkerMock {
  constructor(url, options) {
    assert(url.pathname.endsWith('/assist.worker.ts'))
    assert.equal(options.type, 'module')
    workers.push(this)
  }
  postMessage(input) {
    this.input = input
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
  replace('Worker', WorkerMock)
  replace('fetch', () => {
    throw Error('Unexpected network')
  })
})
afterEach(async () => {
  await disposeAssist()
  for (const undo of undos.reverse()) undo()
  undos.length = 0
})

test('pinned browser runtimes and explicit ONNX artifact lists', () => {
  const pkg = packages.packages['node_modules/@huggingface/transformers']
  assert.equal(pkg.version, '4.3.2')
  assert.equal(
    pkg.integrity,
    'sha512-V3+dqf3iWlRYJ9I9GreM3zGQd0lAXnnoPeddmkOQYWAEE4l/+Fi6p7tx/qVUJlKQgLXGim2W76rTOzz+eC0i7g==',
  )
  assert.equal(packages.packages['node_modules/onnxruntime-web'].version, pkg.dependencies['onnxruntime-web'])
  for (const model of Object.values(ASSIST_MODELS)) {
    assert.match(model.revision, /^[a-f0-9]{40}$/)
    assert.match(model.id, /^[\w-]+\/[\w.-]+$/)
    assert(model.sizeBytes > 0 && model.sizeBytes < 300_000_000)
    assert(Object.keys(model.sha256).some((file) => file.endsWith('_quantized.onnx')))
    for (const [file, sha] of Object.entries(model.sha256)) {
      assert.match(file, /^(?:\w+\.json|onnx\/\w+_quantized\.onnx)$/)
      assert.match(sha, /^[a-f0-9]{64}$/)
    }
  }
})

test('allow the observed caption cache without optional chat template and distinguish interrupted downloads', () => {
  const m = ASSIST_MODELS.caption
  const root = 'https://huggingface.co/' + m.id + '/resolve/' + m.revision + '/'
  const keys = Object.keys(m.sha256)
    .filter((k) => k !== 'chat_template.json')
    .map((k) => root + k)
  assert.equal(cachedFiles('caption', keys), 'Cached on device')
  assert.equal(cachedFiles('caption', []), undefined)
  const partial = keys.filter((key) => !key.endsWith('.onnx'))
  assert.equal(cachedFiles('caption', partial), 'Partial download')
  assert.equal(
    cachedFiles(
      'caption',
      keys.map((k) => k.replace(m.revision, 'old')),
    ),
    'Partial download',
  )
})

test('caption length belongs only to the caption worker and defaults remain optional', async () => {
  const image = new Blob(['png'], { type: 'image/png' })
  for (const maxNewTokens of [0, -1, 257, 2.5, NaN, '64'])
    await assert.rejects(runAssist({ task: 'caption', image, maxNewTokens }), /256 new tokens/)
  await assert.rejects(runAssist({ task: 'depth', image, maxNewTokens: 1 }), /256 new tokens/)
  assert.equal(workers.length, 0)
  for (const limit of [undefined, 1, 256]) {
    const request = runAssist({ task: 'caption', image, text: 'Name this object', maxNewTokens: limit })
    const worker = workers.at(-1)
    assert.equal(worker.input.maxNewTokens, limit)
    worker.reply({ result: { task: 'caption', text: 'Boat' } })
    assert.equal((await request).text, 'Boat')
  }
})

test('reject unsupported tasks and bad inputs before worker startup', async () => {
  await assert.rejects(runAssist({ task: 'constructor' }), /supported/)
  await assert.rejects(runAssist({ task: 'caption', image: new Blob(['x'], { type: 'image/svg+xml' }) }), /PNG/)
  await assert.rejects(runAssist({ task: 'depth' }), /image/)
  await assert.rejects(runAssist({ task: 'suggest', text: ' ' }), /prompt/)
  await assert.rejects(runAssist({ task: 'suggest', text: 'a'.repeat(1201) }), /1,200/)
  await assert.rejects(runAssist({ task: 'transcribe', audio: new Blob() }), /10 MB/)
  await assert.rejects(runAssist({ task: 'depth', signal: AbortSignal.abort() }), { name: 'AbortError' })
  assert.equal(workers.length, 0)
})

test('new image tools only receive the selected image, never unrelated audio or prompt data', async () => {
  const image = new Blob(['test'], { type: 'image/png' })
  for (const task of ['segment', 'detect', 'ocr']) {
    const result = runAssist({ task, image, text: 'unrelated', audio: new Blob(['unrelated']) })
    const worker = workers.at(-1)
    worker.reply({ result: { task, image } })
    await result
    assert.deepEqual(worker.input, { task, image })
    assert.equal(worker.closed, true)
    await assert.rejects(runAssist({ task, image: new Blob(['x'], { type: 'text/plain' }) }), /image/)
  }
  assert.equal(workers.length, 3)
})

test('a foreground prediction cannot reveal invisible pixels and its mask matches the cutout', () => {
  const pixels = Uint8ClampedArray.of(12, 13, 14, 0, 15, 16, 17, 128, 18, 19, 20, 255)
  const mask = Uint8ClampedArray.of(255, 128, 64)
  combineMask(pixels, mask)
  assert.deepEqual([...pixels], [12, 13, 14, 0, 15, 16, 17, 64, 18, 19, 20, 64])
  assert.deepEqual([...mask], [0, 64, 64])
  assert.throws(() => combineMask(pixels, new Uint8Array(2)), /mismatch/)
})

test('detection overlays use visible coordinates with a bounded number of confident labels', () => {
  const item = { label: 'boat', score: 0.77, box: { xmin: -9, ymin: 3, xmax: 36, ymax: 84 } }
  const input = [
    item,
    { ...item, label: 'person', score: 0.95 },
    { ...item, score: NaN },
    { ...item, label: 'N/A' },
    { ...item, box: { ...item.box, xmin: 70 } },
  ]
  assert.deepEqual(annotations(input, 40, 41), [
    { label: 'person', score: 0.95, x: 0, y: 3, w: 36, h: 38 },
    { label: 'boat', score: 0.77, x: 0, y: 3, w: 36, h: 38 },
  ])
  assert.equal(annotations(Array(80).fill(item), 40, 41).length, 20)
  assert.deepEqual(annotations([], 40, 41), [])
})

test('each job receives only its own input, publishes progress and releases the worker', async () => {
  const image = new Blob(['x'], { type: 'image/png' })
  const states = []
  const answer = runAssist({ task: 'depth', image, text: 'unrelated draft', onProgress: (p) => states.push(p) })
  const [worker] = workers
  assert.deepEqual(worker.input, { task: 'depth', image })
  await assert.rejects(runAssist({ task: 'suggest', text: 'another' }), /active tool/)
  await assert.rejects(clearAssistCache('depth'), /active tool/)
  worker.reply({ progress: { label: 'Estimating relative depth' } })
  worker.reply({ result: { task: 'depth', image } })
  assert.deepEqual(await answer, { task: 'depth', image })
  assert.equal(worker.closed, true)
  assert.equal(states.length, 1)
})

test('stop, late replies, failure and explicit disposal leave the next run independent', async () => {
  const options = { task: 'suggest', text: 'a lighthouse' }
  const controller = new AbortController()
  const first = runAssist({ ...options, signal: controller.signal })
  controller.abort()
  await assert.rejects(first, { name: 'AbortError' })
  assert.equal(workers[0].closed, true)
  const second = runAssist(options)
  workers[0].reply({ result: { task: 'suggest', text: 'late' } })
  workers[1].reply({ error: 'Download failed.' })
  await assert.rejects(second, /Download/)
  assert.equal(workers[1].closed, true)
  const third = runAssist(options)
  await disposeAssist()
  await assert.rejects(third, { name: 'AbortError' })
  assert.equal(workers[2].closed, true)
})

test('model request scope excludes mutable revisions, third parties, arbitrary files and uploads', async () => {
  const model = ASSIST_MODELS.depth
  const root = 'https://huggingface.co/' + model.id + '/resolve/' + model.revision + '/'
  const download = checkpointFetch('depth', () => {})
  for (const url of [
    root.replace(model.revision, 'main') + 'config.json',
    root + '../config.json',
    root + 'config.json?input=secret',
    root.replace('huggingface.co', 'example.invalid') + 'config.json',
  ]) {
    await assert.rejects(download(url), /Unapproved/)
  }
  assert.equal((await download(root + 'model.py')).status, 404)
  await assert.rejects(download(root + 'config.json', { method: 'POST' }), /Unapproved/)
  replace('fetch', async () => ({ redirected: true, url: 'https://hf.co.example.invalid?token=secret' }))
  await assert.rejects(download(root + 'config.json'), /^Error: Unexpected model host\.$/)
})

test('cached and remote contents must match the reviewed digest, removal only targets this tool', async () => {
  const model = ASSIST_MODELS.depth
  const url = 'https://huggingface.co/' + model.id + '/resolve/' + model.revision + '/config.json'
  const config = '{\r\n  "model_type": "depth_anything"\r\n}'
  let body = 'corrupt',
    hits = 0
  const deleted = []
  replace('caches', {
    open: async (key) => {
      assert.equal(key, cacheName('depth'))
      return {
        match: async () => new Response(body),
        delete: async () => {
          body = ''
        },
        put: async (_, res) => {
          body = await res.text()
        },
      }
    },
    delete: async (key) => deleted.push(key),
  })
  const download = checkpointFetch('depth', () => {})
  replace('fetch', async () => new Response('unexpected content'))
  await assert.rejects(download(url), /integrity/)
  assert.equal(body, '')
  replace('fetch', async (u, init) => {
    assert.equal(u.href, url)
    assert.equal(init.credentials, 'omit')
    assert.equal(init.referrerPolicy, 'no-referrer')
    hits++
    return new Response(config)
  })
  for (let i = 0; i < 2; i++) assert.equal(await (await download(url)).text(), config)
  assert.equal(hits, 1)
  await assert.rejects(clearAssistCache('unknown'), /supported/)
  await clearAssistCache('depth')
  assert.deepEqual(deleted, ['modiff-assist-depth-v1'])
})

test('an incomplete sentence never replaces an intact ending in a generated suggestion', () => {
  assert.equal(tidyDraft('A lit window. Next wor'), 'A lit window.')
  assert.equal(tidyDraft('Snow falls. Stars shine!'), 'Snow falls. Stars shine!')
  assert.equal(tidyDraft('warm light'), 'warm light…')
  assert.throws(() => tidyDraft('  '), /No text/)
})
