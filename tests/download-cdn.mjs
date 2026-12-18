// Real Hugging Face redirects, CORS and byte ranges. The test injects a
// reader error, retaining a copy of the first response as a checksum oracle.
// No GPU, pipeline, profile or full checkpoint is needed.
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { chromium } from 'playwright'
import { browserOptions } from './browser-options.mjs'
import { invite } from '../scripts/edition.mjs'

assert(invite && process.argv.length === 3 && process.argv[2] === '--live')
const origin = 'http://127.0.0.1:5175'
const server = await createServer({
  server: { host: '127.0.0.1', port: 5175, strictPort: true, hmr: false },
  logLevel: 'error',
})
let browser
try {
  await server.listen()
  browser = await chromium.launch(browserOptions())
  const page = await browser.newPage({ serviceWorkers: 'block' })
  await page.route(origin + '/check', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html><link rel="icon" href="data:,">' }),
  )
  await page.goto(origin + '/check')
  const records = await page.evaluate(async () => {
    const { createModelFetch } = await import('/src/generation/model-fetch.ts')
    const { generationWeights } = await import('/src/generation/cache.ts')
    const { mediaFetch } = await import('/src/media/request.ts')
    const { mediaResources } = await import('/src/media/protocol.ts')
    const hash = async (bytes) => new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)).toHex()
    const records = []
    const network = window.fetch.bind(window)
    const start = 8 * 1024 * 1024
    const end = start + 1024 * 1024
    const split = 393249
    for (const task of ['generate', 'wan', 'ace']) {
      const url = task === 'generate' ? generationWeights[0].url : mediaResources(task).weights[0]
      const signal = AbortSignal.timeout(60000)
      const requests = []
      let expected
      const intercept = async (target, options) => {
        const range = new Headers(options.headers).get('range')
        const offset = start + (requests.length ? split : 0)
        if (
          String(target) !== url ||
          options.credentials !== 'omit' ||
          requests.length > 1 ||
          range !== 'bytes=' + offset + '-' + (end - 1)
        )
          throw Error('Unexpected request for ' + task)
        const res = await network(target, options)
        requests.push({ range, status: res.status, redirected: res.redirected })
        if (res.status !== 206 || Number(res.headers.get('content-length')) !== end - offset) {
          await res.body?.cancel()
          throw Error('Unexpected response for ' + task + ' (' + res.status + ')')
        }
        if (requests.length === 2) return res
        const bytes = new Uint8Array(await res.arrayBuffer())
        expected = await hash(bytes)
        // Only the prefix reaches the loader. Its continuation must fetch
        // the rest again from the pinned file through a new CDN redirect.
        const body = new ReadableStream({
          start(controller) {
            controller.enqueue(bytes.slice(0, split))
          },
          pull(controller) {
            controller.error(new TypeError('Test interruption'))
          },
        })
        return Object.defineProperties(new Response(body, { status: 206, headers: res.headers }), {
          url: { value: res.url },
          redirected: { value: res.redirected },
        })
      }
      window.fetch = intercept
      try {
        const request = task === 'generate' ? createModelFetch(signal) : mediaFetch(task, signal, intercept)
        const res = await request(url, { headers: { Range: 'bytes=' + start + '-' + (end - 1) } })
        const digest = await hash(await res.arrayBuffer())
        if (digest !== expected) throw Error('Reconstructed bytes differ for ' + task)
        records.push({ task, digest, requests })
      } finally {
        window.fetch = network
      }
    }
    return records
  })
  for (const { requests } of records) {
    assert.equal(requests.length, 2)
    assert(requests.every((r) => r.redirected && r.status === 206))
  }
  console.log(JSON.stringify({ platform: process.platform, browser: browser.version(), records }))
} finally {
  await browser?.close()
  await server.close()
}
