// Standalone passive diagnostic. No device, shader, model or flags.
// node tests/gpu-adapters.mjs [--headed]
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { browserOptions } from './browser-options.mjs'

async function inspect() {
  const state = { secure: isSecureContext, webgpu: !!navigator.gpu }
  if (!state.secure || !state.webgpu) return state
  for (const preference of ['high-performance', 'default', 'low-power']) {
    try {
      const adapter = await navigator.gpu.requestAdapter(
        preference === 'default' ? {} : { powerPreference: preference },
      )
      state[preference] = adapter
        ? {
            fallback: adapter.info?.isFallbackAdapter ?? adapter.isFallbackAdapter ?? 'unknown',
            core: adapter.features.has('core-features-and-limits'),
            f16: adapter.features.has('shader-f16'),
          }
        : null
    } catch {
      state[preference] = 'request failed'
    }
  }
  return state
}

const args = process.argv.slice(2)
assert(args.length === 0 || (args.length === 1 && args[0] === '--headed'))
const headless = args.length === 0
const origin = 'http://127.0.0.1:4947'
const browser = await chromium.launch({ ...browserOptions(), headless })
try {
  const page = await browser.newPage({ serviceWorkers: 'block' })
  // Serve only the blank harness and a same-origin worker. Do not override
  // navigator.gpu, browser graphics policies, adapter selection or device IDs.
  await page.route('**/*', (route) => {
    const url = route.request().url()
    if (url === origin + '/')
      return route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>GPU check</title>' })
    if (url === origin + '/probe.js')
      return route.fulfill({
        contentType: 'text/javascript',
        body: '(' + inspect.toString() + ')().then(result => self.postMessage(result))',
      })
    return route.abort()
  })
  await page.goto(origin + '/')
  const timer = setTimeout(() => void browser.close(), 30000)
  timer.unref()
  const main = await page.evaluate(inspect)
  const worker = await page.evaluate(async () => {
    const probe = new Worker('/probe.js')
    try {
      return await new Promise((resolve, reject) => {
        probe.onmessage = (event) => resolve(event.data)
        probe.onerror = () => reject(Error('Worker probe failed'))
      })
    } finally {
      probe.terminate()
    }
  })
  clearTimeout(timer)
  assert(main.secure && worker.secure)
  console.log(JSON.stringify({ platform: process.platform, version: browser.version(), headless, main, worker }))
} finally {
  await browser.close()
}
