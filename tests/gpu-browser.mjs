/* global URL, console, document, location, navigator, queueMicrotask, window */
// No model downloads or GPU work. Use simulated worker replies to exercise
// the production UI recovery path without deliberately resetting hardware.
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { preview } from 'vite'
import { browserOptions } from './browser-options.mjs'

const port = 4863
const base = 'http://127.0.0.1:' + port

// Inject the observed response into both the page and the real probe worker.
// No experimental browser flags, GPU devices, model workers or model downloads.
async function linuxFallback(browser, mode) {
  const page = await browser.newPage({
    userAgent:
      mode === 'missing'
        ? 'Mozilla/5.0 (X11; Linux x86_64) Gecko/20100101 Firefox/161.0'
        : 'Mozilla/5.0 (X11; Linux x86_64) Chrome/159.0.0.0 Safari/537.36',
    viewport: { width: mode === 'stock' ? 1440 : 320, height: 900 },
  })
  page.setDefaultTimeout(10000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  function adapter(status) {
    const gpu = {
      async requestAdapter() {
        if (status === 'stock') return null
        if (status === 'software') return { info: { isFallbackAdapter: true } }
        return { info: { vendor: '', architecture: '', isFallbackAdapter: false }, features: new Set() }
      },
    }
    Object.defineProperty(navigator, 'gpu', { value: status === 'missing' ? undefined : gpu })
  }
  await page.addInitScript(adapter, mode)
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url())
    if (['data:', 'blob:'].includes(url.protocol)) return route.continue()
    if (url.origin !== base || /\/(runtime|upscale|assist)\.worker-/.test(url.pathname)) {
      errors.push(url.pathname)
      return route.abort()
    }
    if (!url.pathname.includes('/probe.worker-')) return route.continue()
    const response = await route.fetch()
    const body = '(' + adapter.toString() + ')(' + JSON.stringify(mode) + ');\n' + (await response.text())
    return route.fulfill({ response, body })
  })
  const button = (name) => page.getByRole('button', { name, exact: true })
  const reason = {
    stock: /No hardware WebGPU adapter.*default graphics/,
    compat: /GPU reset.*compatibility mode/,
    missing: /Linux browser.*WebGPU.*CPU tools.*export/,
    software: /fallback WebGPU adapter.*CPU tools.*export/,
  }[mode]
  await page.goto(base + '/playground/')
  const note = page.locator('.generator .note')
  await note.filter({ hasText: reason }).waitFor()
  await page.getByLabel('Prompt', { exact: true }).fill('Keep my draft')
  assert.equal(await button('Generate image').count(), 0)
  const [worker] = await Promise.all([page.waitForEvent('worker'), button('Check WebGPU again').click()])
  assert.match(worker.url(), /probe\.worker-/)
  await note.filter({ hasText: reason }).waitFor()
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await note.screenshot({ path: 'output/playwright/guard-' + mode + '.png' })
  await page.getByRole('link', { name: 'Browse CPU tools' }).click()
  await page.locator('.local-checks').filter({ hasText: reason }).waitFor()
  assert.equal(await page.getByText('CPU', { exact: true }).count(), 7)
  await button('Open upscaler').click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('alert').filter({ hasText: reason }).waitFor()
  assert(await button('Upscale 2×').isDisabled())
  await page.keyboard.press('Escape')
  await page
    .locator('.model-card')
    .filter({ hasText: 'Predict depth' })
    .getByRole('button', { name: 'Open tool' })
    .click()
  await button('Run on device').waitFor()
  await page.keyboard.press('Escape')
  await button('Open Playground').click()
  assert.equal(await page.getByLabel('Prompt', { exact: true }).inputValue(), 'Keep my draft')
  assert.equal(await button('Generate image').count(), 0)
  assert.deepEqual(errors, [])
  await page.close()
}

const app = await preview({ preview: { port, host: '127.0.0.1', strictPort: true } })
let browser
try {
  browser = await chromium.launch(browserOptions())
  for (const mode of ['stock', 'compat', 'missing', 'software']) await linuxFallback(browser, mode)
  console.log(
    'Linux adapter simulations passed for CPU tools, draft retention and blocked generation and upscaling.',
  )
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  const errors = []
  page.setDefaultTimeout(15000)
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('request', (req) => {
    const url = new URL(req.url())
    if (!['data:', 'blob:'].includes(url.protocol) && url.origin !== base) errors.push('unexpected ' + url.origin)
  })
  await page.addInitScript(() => {
    if (window !== window.parent) return
    Object.defineProperty(navigator, 'gpu', {
      value: { requestAdapter: async () => ({ info: { isFallbackAdapter: false } }) },
    })
    const state = (window.fakeGpu = { created: [], generated: [], terminated: [], checked: 0 })
    const BrowserWorker = window.Worker
    window.Worker = class {
      constructor(url, options) {
        const name = new URL(url, location.href).pathname.match(/\/(runtime|probe|upscale)\.worker[.-]/)?.[1]
        if (!name) return new BrowserWorker(url, options)
        this.name = name
        state.created.push(name)
      }
      postMessage(msg) {
        const reply = (data) => queueMicrotask(() => this.onmessage({ data }))
        if (this.name === 'probe') {
          state.checked++
          return reply(state.checked === 1 ? { ok: false, reason: 'GPU check failed.' } : { ok: true })
        }
        if (this.name === 'upscale') return reply({ gpu: true, error: 'GPU connection lost during upscaling.' })
        if (msg.type === 'stop') return reply({ type: 'stopped' })
        state.generated.push(msg.size)
        if (state.generated.length > 1)
          return reply({ type: 'error', gpu: true, message: 'GPU connection lost during denoising.' })
        const canvas = document.createElement('canvas')
        canvas.width = canvas.height = msg.size
        const ctx = canvas.getContext('2d')
        ctx.fillStyle = 'navy'
        ctx.fillRect(0, 0, msg.size, msg.size)
        canvas.toBlob((image) => reply({ type: 'result', image }))
      }
      terminate() {
        state.terminated.push(this.name)
      }
    }
  })
  const button = (name) => page.getByRole('button', { name, exact: true })
  const link = (name) => page.getByRole('link', { name, exact: true }).first()
  const input = (name) => page.getByLabel(name, { exact: true })
  const state = () => page.evaluate(() => window.fakeGpu)
  await page.goto(base + '/playground/')
  const size = input('Output size')
  await size.waitFor()
  assert.equal(await size.inputValue(), '1024')
  await size.selectOption('768')
  await button('Next image').click()
  await size.selectOption('512')
  await button('Previous image').click()
  assert.equal(await size.inputValue(), '768')
  await page.setViewportSize({ width: 320, height: 760 })
  await size.scrollIntoViewIfNeeded()
  await page.screenshot({ path: 'output/playwright/gpu-preset.png' })
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= 320))
  await page.setViewportSize({ width: 1440, height: 900 })
  await size.selectOption('512')
  await input('Prompt').fill('A blue square')
  await input('Seed').fill('42')
  await button('Generate image').click()
  assert.match(await page.getByRole('dialog').innerText(), /512 × 512 PNG/)
  assert.deepEqual((await state()).created, [])
  await button('Load & generate').click()
  await button('Free GPU').waitFor()
  const hero = page.locator('.hero')
  const first = await hero.getAttribute('src')
  assert(first.startsWith('blob:'))
  assert.equal(
    await hero.evaluate(async (el) => {
      await el.decode()
      return el.naturalWidth
    }),
    512,
  )
  await button('Use in Studio').click()
  const image = page.frameLocator('iframe').locator('.react-flow__node img[src^="blob:"]').first()
  await image.waitFor()
  const source = await image.getAttribute('src')
  await link('Playground').click()
  await size.selectOption('768')
  await button('Generate image').click()
  await page.getByText('GPU connection lost during denoising.', { exact: true }).waitFor()
  const check = button('Check WebGPU again')
  await check.waitFor()
  assert.equal(await hero.getAttribute('src'), first)
  assert.equal(await input('Prompt').inputValue(), 'A blue square')
  assert.equal(await input('Seed').inputValue(), '42')
  assert.equal(await size.inputValue(), '768')
  assert.deepEqual((await state()).generated, [512, 768])
  assert.deepEqual((await state()).terminated, ['runtime'])
  await button('Upscale image 2×').click()
  assert(await button('Upscale 2×').isDisabled())
  await page.keyboard.press('Escape')
  await check.click()
  await page
    .getByText(/GPU check failed/)
    .first()
    .waitFor()
  assert.equal(await button('Generate image').count(), 0)
  await check.click()
  await button('Generate image').waitFor()
  assert.deepEqual((await state()).generated, [512, 768])
  await button('Upscale image 2×').click()
  await button('Upscale 2×').click()
  await page.getByText('GPU connection lost during upscaling.', { exact: true }).waitFor()
  await page.keyboard.press('Escape')
  await check.waitFor()
  assert.equal(await hero.getAttribute('src'), first)
  await link('Studio').click()
  assert.equal(await image.getAttribute('src'), source)
  assert.deepEqual((await state()).terminated, ['runtime', 'probe', 'probe', 'upscale'])
  assert.deepEqual(errors, [])
  console.log(
    'Simulated worker loss passed for generation and upscaling, explicit recheck, size selection and preserved Studio source.',
  )
} finally {
  await browser?.close()
  app.httpServer.close()
}
