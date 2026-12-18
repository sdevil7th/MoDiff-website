// Exercise navigation and model consent without requiring a GPU or downloading weights.
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import { chromium } from 'playwright'
import { preview } from 'vite'
import { browserOptions } from './browser-options.mjs'

const port = 4889
const base = 'http://127.0.0.1:' + port
const out = 'output/playwright/start/'
await fs.mkdir(out, { recursive: true })
const server = await preview({
  build: { outDir: process.env.MODIFF_UI_DIST || 'dist' },
  preview: { host: '127.0.0.1', port, strictPort: true },
})
let browser, page
try {
  browser = await chromium.launch(browserOptions())
  page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(12000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('request', (r) => {
    const u = new URL(r.url())
    if (['data:', 'blob:'].includes(u.protocol)) return
    if (u.origin !== base || u.pathname.includes('.worker-') || r.method() !== 'GET') errors.push(u.pathname)
  })
  // Only the capability query is simulated. Both dialogs must stop before inference.
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'gpu', {
      value: location.search === '?cpu' ? undefined : { requestAdapter: async () => ({ info: {} }) },
    })
  })
  const dialog = page.getByRole('dialog', { name: 'Quick start' })
  const frame = page.frameLocator('iframe')
  const button = (name) => page.getByRole('button', { name, exact: true })
  const link = (name) => page.getByRole('link', { name, exact: true })
  const open = async () => {
    await button('Quick start').click()
    await dialog.locator('img').evaluate((i) => i.decode())
    assert(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth))
  }
  const shot = (name) => page.screenshot({ path: out + name + '.png' })
  await page.goto(base)
  const template = frame.getByRole('button', { name: /^Text to image/ })
  await template.waitFor()
  assert.equal(await page.getByRole('dialog').count(), 0)
  await open()
  await dialog.getByRole('button', { name: /^Create an image/ }).waitFor()
  await shot('desktop')
  await page.keyboard.press('Escape')
  assert(await button('Quick start').evaluate((el) => document.activeElement === el))
  await open()
  await dialog.getByRole('link', { name: /^Build a workflow/ }).click()
  await template.click()
  const prompt = frame.locator('.react-flow__node').getByRole('textbox', { name: 'Prompt *', exact: true })
  await prompt.waitFor()
  await frame.getByText('Preparing workflow', { exact: true }).waitFor({ state: 'hidden' })
  const draft = 'Orange clouds suspended over a sunlit valley'
  await prompt.click()
  await prompt.fill(draft)
  await prompt.blur()
  await frame.getByRole('button', { name: 'Use prompt in browser' }).waitFor()
  await open()
  await dialog.getByRole('button', { name: /^Export a Studio draft/ }).click()
  await button('Download workflow').waitFor()
  await page.keyboard.press('Escape')
  await open()
  await dialog.getByRole('button', { name: /^Create an image/ }).click()
  await page.waitForFunction(() => document.activeElement?.id === 'prompt')
  const field = page.getByRole('textbox', { name: 'Prompt', exact: true })
  await field.fill('A separate Playground prompt')
  await button('Generate image').click()
  await page.getByRole('dialog', { name: 'Run on this device?' }).waitFor()
  await button('Cancel').click()
  await button('About this beta').click()
  await open()
  await dialog.getByRole('link', { name: /^Explore examples/ }).click()
  await page.locator('.gallery-item').nth(1).getByRole('button').click()
  await link('Studio').click()
  await open()
  await dialog.getByText('Kolkata at dusk').waitFor()
  await dialog.getByRole('button', { name: /^Try a depth map/ }).click()
  await page.getByRole('dialog', { name: 'Predict depth' }).getByText('Kolkata at dusk').waitFor()
  await button('Run on device').waitFor()
  await page.keyboard.press('Escape')
  assert.equal(await prompt.inputValue(), draft)
  await open()
  await link('Desktop installation and import guide').click()
  await page.getByText('Workflows → Import workflow file').waitFor()
  await link('Playground').first().click()
  await button('Select Pine Lake').click()
  assert.equal(await field.inputValue(), 'A separate Playground prompt')
  await link('Studio').click()
  assert.equal(await prompt.inputValue(), draft)

  await page.setViewportSize({ width: 320, height: 680 })
  await page.goto(base + '/?cpu')
  await page.locator('.loading').waitFor({ state: 'hidden' })
  await open()
  await dialog.getByText(/WebGPU unavailable/).waitFor()
  assert.equal(await dialog.getByRole('button', { name: /^Create an image/ }).count(), 0)
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await shot('mobile')
  await dialog.getByRole('button', { name: /^Try a depth map/ }).click()
  await button('Run on device').waitFor()
  await page.keyboard.press('Escape')
  await open()
  await dialog.getByRole('link', { name: /^Check device support/ }).click()
  await button('Check device').waitFor()
  assert.deepEqual(errors, [])
  console.log(
    'Quick start passed optional entry, desktop and mobile paths, draft retention, CPU and GPU consent, device fallback, export review and local-only requests.',
  )
} catch (error) {
  await page?.screenshot({ path: out + 'failure.png' }).catch(() => {})
  throw error
} finally {
  await browser?.close()
  server.httpServer.close()
}
