/** Synthetic Cache API + IndexedDB fixtures in a disposable browser context. */
import { createServer } from 'vite'
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
const server = await createServer({
  configFile: false,
  publicDir: false,
  server: { host: '127.0.0.1', port: 4807, strictPort: true, hmr: false },
})
let browser
try {
  await server.listen()
  browser = await chromium.launch({
    channel: 'chrome',
    headless: true,
    chromiumSandbox: true,
    args: ['--disable-gpu'],
  })
  const page = await browser.newPage()
  const external = []
  await page.route('https://**/*', (r) => {
    external.push(r.request().url())
    return r.abort()
  })
  await page.route('http://127.0.0.1:4807/', (r) =>
    r.fulfill({ body: '<!doctype html><title>Cache test</title>', contentType: 'text/html' }),
  )
  await page.goto('http://127.0.0.1:4807/')
  const result = await page.evaluate(async () => {
    const { clearUpscaleCache } = await import('/src/upscale/index.ts')
    const { weights, vae, configFiles } = await import('/src/upscale/protocol.ts')
    const open = async (name) =>
      new Promise((resolve, reject) => {
        const request = indexedDB.open(name)
        request.onupgradeneeded = () => {
          request.result.createObjectStore('chunks')
          request.result.createObjectStore('meta')
        }
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })
    const done = (tx) =>
      new Promise((resolve, reject) => {
        tx.oncomplete = resolve
        tx.onabort = () => reject(tx.error)
      })
    const sources = [
      ['gguf-cache-v1', weights],
      ['safetensors-cache-v1', vae],
    ]
    await clearUpscaleCache()
    const absent = (await indexedDB.databases()).length === 0
    for (const [name, url] of sources) {
      const db = await open(name)
      const tx = db.transaction(['chunks', 'meta'], 'readwrite')
      for (const key of [url, url + '-other']) {
        tx.objectStore('meta').put(true, key)
        tx.objectStore('chunks').put(true, [key, 0, 32])
        tx.objectStore('chunks').put(true, [key, 32, 64])
      }
      await done(tx)
      db.close()
    }
    const cache = await caches.open('resource-cache-v1')
    for (const url of [...configFiles, weights + '-other']) await cache.put(url, new Response('config'))
    await clearUpscaleCache()
    await clearUpscaleCache()
    const keys = []
    for (const [name, url] of sources) {
      const db = await open(name)
      const tx = db.transaction(['chunks', 'meta'])
      const meta = tx.objectStore('meta').getAllKeys()
      const chunks = tx.objectStore('chunks').getAllKeys()
      await done(tx)
      db.close()
      keys.push(
        meta.result.length === 1 &&
          chunks.result.length === 2 &&
          meta.result[0] === url + '-other' &&
          chunks.result.every(([key]) => key === url + '-other'),
      )
    }
    const config = await cache.keys()
    return { absent, keys, scoped: config.length === 1 && config[0].url === weights + '-other' }
  })
  assert.deepEqual(external, [])
  assert.deepEqual(result, { absent: true, keys: [true, true], scoped: true })
  console.log('Cleared both model caches, preserved unrelated entries and made no external requests.')
} finally {
  await browser?.close()
  await server.close()
}
