/** Opt-in WebGPU smoke test. Fetches ~3.9 GB from the Hub on a cold profile.
 * Run with node scripts/benchmark.mjs --live; add --keep to reuse that test cache.
 * Does not read or write the user's Chrome profile. */
import { chromium } from 'playwright'
import { build } from 'vite'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'

if (!process.argv.includes('--live'))
  throw new Error('Pass --live to run a real WebGPU generation and download the checkpoint.')
const keep = process.argv.includes('--keep')
const port = 4751
const origin = 'http://127.0.0.1:' + port
const profile = join(tmpdir(), 'modiff-webgpu-test-20261216-v1')
const directory = await mkdtemp(join(tmpdir(), 'modiff-benchmark-'))
const built = await build({
  configFile: false,
  publicDir: false,
  worker: { format: 'es' },
  build: {
    write: false,
    target: 'es2022',
    rolldownOptions: {
      input: resolve('src/generation/index.ts'),
      preserveEntrySignatures: 'strict',
      output: { entryFileNames: 'benchmark.js' },
    },
  },
})
const files = new Map(built.output.map((item) => ['/' + item.fileName, item.code ?? item.source]))
const csp =
  "default-src 'none'; script-src 'self'; worker-src 'self'; connect-src 'self' https://huggingface.co https://*.hf.co"
const server = createServer((req, res) => {
  if (req.headers.host !== '127.0.0.1:' + port || req.method !== 'GET') {
    res.writeHead(403).end()
    return
  }
  res.setHeader('Content-Security-Policy', csp)
  res.setHeader('Referrer-Policy', 'no-referrer')
  if (req.url === '/') {
    res.setHeader('Content-Type', 'text/html')
    res.end('<!doctype html><title>Local WebGPU test</title>')
    return
  }
  if (!files.has(req.url)) {
    res.writeHead(404).end()
    return
  }
  res.setHeader('Content-Type', 'text/javascript')
  res.end(files.get(req.url))
})
server.listen(port, '127.0.0.1')
await once(server, 'listening')
let browser
const scrub = (text) => text.replace(/https?:\/\/[^\s"']+/g, '[URL]').slice(0, 350)
try {
  browser = keep
    ? await chromium.launchPersistentContext(profile, {
        channel: 'chrome',
        headless: true,
        chromiumSandbox: true,
      })
    : await chromium.launch({ channel: 'chrome', headless: true, chromiumSandbox: true })
  const context = keep ? browser : await browser.newContext()
  const page = await context.newPage()
  const domains = new Set()
  const violations = []
  context.on('request', (req) => {
    const u = new URL(req.url())
    if (u.origin === origin) return
    if (!domains.has(u.hostname)) console.log('Remote host', u.hostname)
    domains.add(u.hostname)
    if (
      !['GET', 'HEAD', 'OPTIONS'].includes(req.method()) ||
      u.protocol !== 'https:' ||
      !(u.hostname === 'huggingface.co' || u.hostname.endsWith('.hf.co'))
    )
      violations.push(u.hostname)
  })
  context.on('requestfailed', (req) =>
    console.log('Request failed', new URL(req.url()).hostname, scrub(req.failure().errorText)),
  )
  context.on('response', (res) => {
    if (res.status() >= 400) console.log('HTTP error', res.status(), new URL(res.url()).hostname)
  })
  page.on('console', (m) => console.log('browser', m.type(), scrub(m.text())))
  page.on('pageerror', (e) => console.error(scrub(e.message)))
  await page.goto(origin)
  console.log('Output', directory)
  const status = await page.evaluate(async () => {
    window.engine = await import('/benchmark.js')
    return await window.engine.checkDevice()
  })
  assert.equal(status.ok, true, status.reason)
  assert.equal(domains.size, 0, 'Device check should not request remote assets')
  const results = []
  for (const seed of [42, 43]) {
    const { bytes, ...summary } = await page.evaluate(async (seed) => {
      const t = performance.now()
      let last = -5000
      const image = await window.engine.generate({
        seed,
        prompt:
          'A small red sailboat on a turquoise alpine lake, snow-covered peaks in the distance, sunlight reflecting on the water, wide landscape photograph.',
        onProgress(p) {
          if (performance.now() - last < 5000 && p.stage === 'loading') return
          console.log(Math.round(performance.now() - t), p.label, p.loadedBytes ?? '')
          last = performance.now()
        },
      })
      const elapsed = performance.now() - t
      const bitmap = await createImageBitmap(image)
      const { width, height } = bitmap
      bitmap.close()
      const data = new Uint8Array(await image.arrayBuffer())
      const hash = await crypto.subtle.digest('SHA-256', data)
      return {
        seed,
        elapsed,
        width,
        height,
        mime: image.type,
        sha256: new Uint8Array(hash).toHex(),
        bytes: data.toBase64(),
      }
    }, seed)
    assert.equal(summary.mime, 'image/png')
    assert.equal(summary.width, 1024)
    assert.equal(summary.height, 1024)
    await writeFile(join(directory, 'seed-' + seed + '.png'), Buffer.from(bytes, 'base64'))
    results.push(summary)
    console.log(summary)
  }
  assert.notEqual(results[0].sha256, results[1].sha256)
  const storage = await page.evaluate(async () => {
    const controller = new AbortController()
    const p = window.engine.generate({ seed: 0, prompt: 'A green cup', signal: controller.signal })
    controller.abort()
    const cancelled = await p.then(
      () => false,
      (e) => e.name === 'AbortError',
    )
    await window.engine.dispose()
    const db = (await indexedDB.databases()).map((db) => db.name)
    return { db, cache: await caches.keys(), usage: await navigator.storage.estimate(), cancelled }
  })
  assert(storage.cancelled)
  console.log({ storage, violations })
  assert.deepEqual(violations, [])
  await writeFile(
    join(directory, 'results.json'),
    JSON.stringify({ results, storage, domains: [...domains] }, null, 2),
  )
} finally {
  await browser?.close()
  server.closeAllConnections()
  server.close()
}
