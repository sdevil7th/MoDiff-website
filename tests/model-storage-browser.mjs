// Exercise real storage and confirmations in a clean profile without downloading weights.
import assert from 'node:assert/strict'
import { preview } from 'vite'
import { chromium } from 'playwright'
import { browserOptions } from './browser-options.mjs'
import { MODEL } from '../src/generation/protocol.ts'
import { weights, vae, UPSCALE_MODEL } from '../src/upscale/protocol.ts'
import { ASSIST_MODELS, cacheName } from '../src/assist/protocol.ts'
import fs from 'node:fs/promises'

const out = 'output/playwright/model-storage'
await fs.mkdir(out, { recursive: true })
const port = 4831
const base = 'http://127.0.0.1:' + port
const server = await preview({
  build: { outDir: process.env.MODIFF_UI_DIST || 'dist' },
  preview: { host: '127.0.0.1', port, strictPort: true },
})
let browser, page
try {
  browser = await chromium.launch(browserOptions())
  page = await browser.newPage({ viewport: { width: 1440, height: 880 } })
  page.setDefaultTimeout(10000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('request', (r) => {
    const u = new URL(r.url())
    if (u.origin !== base || r.method() !== 'GET' || u.pathname.includes('.worker-')) errors.push(u.pathname)
  })
  const button = (name) => page.getByRole('button', { name, exact: true })
  const card = (name) =>
    page.locator('.model-card').filter({ has: page.getByRole('heading', { name, exact: true }) })
  await page.goto(base + '/models/')
  await card('Generate image').getByText('Download required').waitFor()
  const prefix = 'https://huggingface.co/' + MODEL.id + '/resolve/' + MODEL.revision + '/'
  const cpu = ASSIST_MODELS.detect
  const cpuRoot = 'https://huggingface.co/' + cpu.id + '/resolve/' + cpu.revision + '/'
  const empty = await page.evaluate(
    async ({ prefix, weights, vae, cpu, cache }) => {
      const empty = (await indexedDB.databases()).length === 0 && (await caches.keys()).length === 0
      const seed = async (name, keys) => {
        const db = await new Promise((resolve, reject) => {
          const r = indexedDB.open(name, 2)
          r.onupgradeneeded = () => {
            r.result.createObjectStore('chunks')
            r.result.createObjectStore('meta')
          }
          r.onsuccess = () => resolve(r.result)
          r.onerror = () => reject(r.error)
        })
        const tx = db.transaction(['chunks', 'meta'], 'readwrite')
        for (const key of keys) {
          tx.objectStore('meta').put({ size: 1024 }, key)
          tx.objectStore('chunks').put(new Blob([new Uint8Array(90)]), [key, 10, 100])
          tx.objectStore('chunks').put(new Blob([new Uint8Array(50)]), [key, 70, 120])
        }
        await new Promise((resolve, reject) => {
          tx.oncomplete = resolve
          tx.onabort = () => reject(tx.error)
        })
        db.close()
      }
      await seed('bonsai-image-v1', [prefix + 'text_encoder-mlx-4bit/model.safetensors'])
      await seed('gguf-cache-v1', [weights, weights + '-unrelated'])
      await seed('safetensors-cache-v1', [vae, vae + '-unrelated'])
      const files = await caches.open(cache)
      for (const u of cpu) await files.put(u, new Response('test', { headers: { 'Content-Length': '4' } }))
      localStorage.setItem('modiff.website.document.sample', 'untouched')
      return empty
    },
    { prefix, weights, vae, cpu: Object.keys(cpu.sha256).map((k) => cpuRoot + k), cache: cacheName('detect') },
  )
  assert(empty)
  await button('Refresh storage').click()
  await card('Generate image').getByText('Partial download').waitFor()
  await card('Generate image').getByText('110 B in weight ranges · 1 of 3 components').waitFor()
  await card('Upscale image').getByText('220 B in weight ranges · 2 of 2 components').waitFor()
  await card('Detect objects').getByText('Cached on device').waitFor()
  await card('Detect objects').getByText('12 B · 3 cached files').waitFor()
  for (const width of [1440, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 870 })
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    if (width === 1440 || width === 320)
      await page.screenshot({ path: out + '/inventory-' + width + '.png', fullPage: true })
  }
  await button('Remove ' + MODEL.name).click()
  await button('Cancel').click()
  await card('Generate image').getByText('Partial download').waitFor()
  await page.evaluate(async (name) => {
    const cache = await caches.open(name)
    const [file] = await cache.keys()
    await cache.delete(file)
  }, cacheName('detect'))
  await button('Refresh storage').click()
  await card('Detect objects').getByText('Partial download').waitFor()
  await card('Detect objects').getByText('8 B · 2 cached files').waitFor()
  // Hold the first removal in flight and make its cache operation fail.
  // A second activation must be blocked, then retry must remain possible.
  await page.evaluate(() => {
    const original = caches.delete.bind(caches)
    caches.delete = () =>
      new Promise((_, reject) => {
        window.failOnce = () => {
          caches.delete = original
          reject(new Error('Storage is busy.'))
        }
      })
  })
  await button('Remove ' + cpu.name).click()
  await button('Remove model').click()
  await button('Removing…').waitFor()
  assert(await button('Removing…').isDisabled())
  assert(await button('Cancel').isDisabled())
  await page.keyboard.press('Escape')
  assert(await page.getByRole('dialog').isVisible())
  await page.evaluate(() => window.failOnce())
  await page.getByText('Storage is busy.', { exact: true }).waitFor()
  await button('Cancel').click()
  assert(await page.evaluate((key) => caches.has(key), cacheName('detect')))
  for (const [title, m] of [
    ['Upscale image', UPSCALE_MODEL],
    ['Generate image', MODEL],
    ['Detect objects', cpu],
  ]) {
    await button('Remove ' + m.name).click()
    await page.getByRole('dialog').getByText(m.name, { exact: false }).waitFor()
    await button('Remove model').click()
    await card(title).getByText('Download required').waitFor()
  }
  const remaining = await page.evaluate(async (cache) => {
    const db = await new Promise((resolve) => {
      const req = indexedDB.open('gguf-cache-v1')
      req.onsuccess = () => resolve(req.result)
    })
    const keys = await new Promise((resolve) => {
      const req = db.transaction('chunks').objectStore('chunks').getAllKeys()
      req.onsuccess = () => resolve(req.result)
    })
    db.close()
    return [
      localStorage.getItem('modiff.website.document.sample'),
      await caches.has(cache),
      keys.map(([url]) => url),
    ]
  }, cacheName('detect'))
  assert.deepEqual(remaining, ['untouched', false, [weights + '-unrelated', weights + '-unrelated']])
  await page.addInitScript(() => {
    Object.defineProperty(window, 'caches', { value: undefined })
    Object.defineProperty(window, 'indexedDB', { value: undefined })
  })
  await page.reload()
  await page.getByText('Storage unavailable', { exact: true }).nth(8).waitFor()
  assert.equal(await page.locator('.model-card .icon').count(), 0)
  assert.deepEqual(errors, [])
  console.log(
    'Model storage passed sparse ranges, partial and complete files, cancellation, busy and failed removal, retry, scoped removal and denied storage.',
  )
} catch (error) {
  await page?.screenshot({ path: out + '/failure.png', fullPage: true }).catch(() => {})
  throw error
} finally {
  await browser?.close()
  server.httpServer.close()
}
