// Offline integration check. Serve the actual bundled worker and reviewed WASM
// from memory. Stop at the model boundary without contacting the beta or Hub.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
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
const requests = []
let interrupted = false
const browser = await chromium.launch(browserOptions())
try {
  const context = await browser.newContext({ offline: true, serviceWorkers: 'block' })
  await context.route('**/*', async (route) => {
    const url = route.request().url()
    if (url === origin + '/')
      return route.fulfill({ contentType: 'text/html', headers: pageHeaders, body: '<title>Test</title>' })
    if (url === origin + '/' + worker.fileName)
      return route.fulfill({ contentType: 'text/javascript', headers: pageHeaders, body: worker.code })
    if (url === root + 'manifest.json')
      return route.fulfill({ json: Array.from({ length: count }, (_, i) =>
        createHash('sha256').update(zipped.subarray(i * size, (i + 1) * size)).digest('hex')) })
    requests.push(url)
    if (!url.startsWith(root)) return route.fulfill({ status: 403 })
    const index = Number(url.slice(root.length))
    if (index === 2 && !interrupted) {
      interrupted = true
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
  const error = await page.evaluate(
    (path) =>
      new Promise((resolve, reject) => {
        const worker = new Worker(path, { type: 'module' })
        const timer = setTimeout(() => reject(Error('Worker timed out')), 20000)
        worker.onerror = (event) => reject(Error(event.message))
        worker.onmessage = ({ data }) => {
          if (data.progress) return
          clearTimeout(timer)
          worker.terminate()
          resolve(data.error)
        }
        worker.postMessage({ task: 'suggest', text: 'A red sailboat' })
      }),
    '/' + worker.fileName,
  )
  const parts = Array.from({ length: count }, (_, i) => root + i)
  parts.splice(2, 0, root + 2)
  assert.deepEqual(requests.slice(0, parts.length), parts, error)
  assert(requests.length > parts.length && requests.slice(parts.length).every((url) => url.startsWith(hub)))
  assert.match(error, /model file unavailable/i)
  assert.deepEqual(await page.evaluate(() => indexedDB.databases()), [])
  console.log('Verified packaged worker runtime fragments, interrupted retry and handoff to pinned model')
} finally {
  await browser.close()
}
