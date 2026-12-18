// Offline integration check. Serve the actual bundled worker and reviewed WASM
// from memory. Stop at the model boundary without contacting the beta or Hub.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { gzipSync } from 'node:zlib'
import { chromium } from 'playwright'
import { build } from 'vite'
import { pageHeaders } from '../scripts/headers.ts'
import { browserOptions } from './browser-options.mjs'
import { ASSIST_MODELS } from '../src/assist/protocol.ts'

const { output } = await build({
  configFile: false,
  publicDir: false,
  resolve: { alias: { 'onnxruntime-web/webgpu': 'onnxruntime-web/wasm' } },
  build: {
    write: false,
    target: 'es2022',
    rollupOptions: { input: 'src/assist/assist.worker.ts' },
  },
})
const wasm = output.find((item) => item.fileName.endsWith('.wasm'))
const worker = output.find((item) => item.isEntry)
const zipped = gzipSync(wasm.source, { level: 9 })
const size = 262144
const count = Math.ceil(zipped.length / size)
const origin = 'https://modiff.sourav-das.in'
const root = origin + '/' + wasm.fileName + '.part/'
const model = ASSIST_MODELS.suggest
const hub = 'https://huggingface.co/' + model.id + '/resolve/' + model.revision + '/'
const manifest = Array.from({ length: count }, (_, i) =>
  createHash('sha256').update(zipped.subarray(i * size, (i + 1) * size)).digest('hex'))
const latencyMs = 100
const requests = []
let interrupt = false, active = 0, peak = 0
const browser = await chromium.launch(browserOptions())
try {
  const context = await browser.newContext({ offline: true, serviceWorkers: 'block' })
  await context.route('**/*', async (route) => {
    const url = route.request().url()
    if (url === origin + '/')
      return route.fulfill({ contentType: 'text/html', headers: pageHeaders, body: '<title>Test</title>' })
    if (url === origin + '/' + worker.fileName)
      return route.fulfill({ contentType: 'text/javascript', headers: pageHeaders, body: worker.code })
    requests.push(url)
    if (!url.startsWith(root)) return route.fulfill({ status: 403 })
    // Hold all runtime requests for the same simulated round trip.
    peak = Math.max(peak, ++active)
    await delay(latencyMs)
    active--
    if (url === root + 'manifest.json') return route.fulfill({ json: manifest })
    const index = Number(url.slice(root.length))
    if (index === 2 && interrupt) {
      interrupt = false
      return route.abort()
    }
    const body = zipped.subarray(index * size, (index + 1) * size)
    return route.fulfill({
      contentType: 'application/octet-stream',
      headers: {
        'X-MoDiff-Part': index + '/' + count,
        'X-MoDiff-SHA256': createHash('sha256').update(body).digest('hex'),
      },
      body,
    })
  })
  const page = await context.newPage()
  await page.goto(origin)
  // Serial network-only lower bound. This excludes worker startup, integrity
  // checks, decompression and persistence, all included in the actual runs.
  const serialMs = await page.evaluate(async (prefix) => {
    const start = performance.now()
    const hashes = await (await fetch(prefix + 'manifest.json')).json()
    for (let i = 0; i < hashes.length; ++i) await (await fetch(prefix + i)).arrayBuffer()
    return Math.round(performance.now() - start)
  }, root)
  const files = [root + 'manifest.json', ...Array.from({ length: count }, (_, i) => root + i)]
  assert.deepEqual(requests.splice(0), files)
  assert.equal(peak, 1)
  const run = () => page.evaluate(
    (path) =>
      new Promise((resolve, reject) => {
        const start = performance.now()
        const worker = new Worker(path, { type: 'module' })
        const timer = setTimeout(() => reject(Error('Worker timed out')), 20000)
        worker.onerror = (event) => reject(Error(event.message))
        worker.onmessage = ({ data }) => {
          if (data.progress) return
          clearTimeout(timer)
          worker.terminate()
          resolve({ error: data.error, ms: Math.round(performance.now() - start) })
        }
        worker.postMessage({ task: 'suggest', text: 'A red sailboat' })
      }),
    '/' + worker.fileName,
  )
  const check = async (expected) => {
    peak = 0
    const { error, ms } = await run()
    const traffic = requests.splice(0)
    assert.deepEqual(traffic.slice(0, expected.length).sort(), expected.toSorted(), error)
    assert(traffic.length > expected.length && traffic.slice(expected.length).every((url) => url.startsWith(hub)))
    assert.match(error, /model file unavailable/i)
    assert(expected.length ? peak > 1 && peak <= 4 : peak === 0)
    return ms
  }
  const coldMs = await check(files)
  const concurrency = peak
  const cachedMs = await check([])
  // Corrupt the sole cached gzip entry. Recovery must check the network
  // package, re-request the failed part exactly once and repair the cache.
  await page.evaluate(async () => {
    const cache = await caches.open('modiff-runtime-v1')
    const keys = await cache.keys()
    if (keys.length !== 1) throw Error('Missing verified runtime')
    await cache.put(keys[0], new Response('invalid gzip'))
  })
  interrupt = true
  const repairMs = await check([...files, root + 2])
  assert.equal(interrupt, false)
  await check([])
  assert.deepEqual(await page.evaluate(() => indexedDB.databases()), [])
  console.log(JSON.stringify({ latencyMs, serialMs, concurrency, coldMs, cachedMs, repairMs }))
  console.log('Verified packaged worker runtime fragments, interrupted retry and handoff to pinned model')
} finally {
  await browser.close()
}
