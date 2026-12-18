// Live regression for the original reported failure. One new profile on one
// HTTPS origin, from Playground download through Studio and explicit removal.
import assert from 'node:assert/strict'
import { writeFile, readFile } from 'node:fs/promises'
import { chromium } from 'playwright'
import { browserOptions, buildId } from './browser-options.mjs'
import { hosted, protect, digest } from './private-origin.mjs'
import { ASSIST_MODELS } from '../src/assist/protocol.ts'
assert(hosted && process.argv.includes('--live'))
const browser = await chromium.launch(browserOptions())
const name = ASSIST_MODELS.depth.name
const record = {
  build: buildId(),
  platform: process.platform,
  browser: browser.version(),
  checked: 0,
  requests: 0,
}
let page
try {
  const ctx = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 1440, height: 960 } })
  const finish = await protect(ctx, 'studio-shared')
  const errors = [],
    checks = []
  let allowed = false
  await ctx.route('**/*', (route) => {
    const req = route.request()
    const url = new URL(req.url())
    if (['blob:', 'data:'].includes(url.protocol) || url.origin === hosted) return route.fallback()
    if (
      allowed &&
      req.method() === 'GET' &&
      url.protocol === 'https:' &&
      (url.hostname === 'huggingface.co' || url.hostname.endsWith('.hf.co'))
    ) {
      record.requests++
      return route.fallback()
    }
    errors.push('Unexpected external request')
    return route.abort()
  })
  page = await ctx.newPage()
  page.setDefaultTimeout(60000)
  page.on('pageerror', () => errors.push('Uncaught error'))
  page.on('websocket', () => errors.push('Websocket'))
  page.on('response', (res) => {
    const url = new URL(res.url())
    if (url.origin !== hosted) return
    const path = url.pathname.endsWith('/') ? url.pathname + 'index.html' : url.pathname
    if (!/^\/[\w./-]+$/.test(path) || path.includes('..')) {
      errors.push('Unknown path')
      return
    }
    checks.push(
      Promise.all([res.body(), readFile('dist' + path)])
        .then(([bytes, expected]) => {
          assert.equal(digest(bytes), digest(expected))
          record.checked++
        })
        .catch(() => errors.push('Asset mismatch ' + path)),
    )
  })
  const frame = page.frameLocator('iframe')
  const button = (name, root = page) => root.getByRole('button', { name, exact: true }).first()
  const go = async (name) => page.getByRole('link', { name, exact: true }).first().click()
  await page.goto(hosted + '/app/')
  await frame.getByPlaceholder('Search workflows and actions').fill('depth')
  await frame.getByTestId('workflow-task-depth_estimation').click()
  const readiness = frame.getByTestId('web-readiness')
  const picker = frame.getByRole('dialog', { name: 'Choose model' })
  await button('Choose browser model', readiness).click()
  await button('Downloaded', picker).click()
  await picker.getByText(/No complete download/).waitFor()
  await page.keyboard.press('Escape')
  await go('Playground')
  const chooser = page.waitForEvent('filechooser')
  await button('Open PNG').click()
  await (await chooser).setFiles('output/upscale/input.png')
  await page.locator('.hero[src^="blob:"]').waitFor()
  await button('Predict depth').click()
  await button('Run on device').waitFor()
  assert.deepEqual(errors, [])
  allowed = true
  await button('Run on device').click()
  const pixels = async (img) =>
    img.evaluate(async (image) => {
      await image.decode()
      const c = document.createElement('canvas')
      c.width = image.naturalWidth
      c.height = image.naturalHeight
      const g = c.getContext('2d')
      g.drawImage(image, 0, 0)
      const hash = await crypto.subtle.digest('SHA-256', g.getImageData(0, 0, c.width, c.height).data)
      return [c.width, c.height, ...new Uint8Array(hash)]
    })
  const output = page.locator('.map-result')
  await output.waitFor({ timeout: 180000 })
  const first = await pixels(output)
  assert.deepEqual(first.slice(0, 2), [256, 256])
  allowed = false
  assert(record.requests > 0)
  await button('Close').click()
  await button('Use in Studio').click()
  await button('Insert image').click()
  await page.getByText(/Image added to Media Input/).waitFor()
  await button('Choose browser model', readiness).click()
  await button('Downloaded', picker).click()
  await picker.getByTestId('browser-model').getByText(name, { exact: true }).click()
  await readiness.getByText(/Downloaded/).waitFor()
  await frame.getByTestId('studio-run').click()
  const dialog = page.getByRole('dialog', { name: 'Run in browser' })
  await dialog.getByText(/Downloaded in this browser/).waitFor()
  await button('Run on device', dialog).click()
  const result = dialog.locator('img[alt="Browser result"]')
  await result.waitFor({ timeout: 120000 })
  assert.deepEqual(await pixels(result), first)
  await button('Done', dialog).click()
  await frame.locator('.react-flow__node img[alt="Browser result"]').waitFor()
  record.identicalOutput = true
  await go('Models')
  await page.locator('article').filter({ hasText: name }).getByText('Cached on device').waitFor()
  await button('Remove ' + name).click()
  await button('Remove model').click()
  await page.getByText(name + ' removed from this browser.', { exact: true }).waitFor()
  await go('Studio')
  await readiness.getByText(/Download required/).waitFor()
  await button('Change browser model', readiness).click()
  await button('Downloaded', picker).click()
  await picker.getByText(/No complete download/).waitFor()
  record.removalReflected = true
  await page.keyboard.press('Escape')
  await frame.locator('.react-flow__node img[alt="Browser result"]').waitFor()
  record.previewRetained = true
  await Promise.all(checks)
  await finish()
  assert.deepEqual(errors, [])
  assert(record.checked > 10)
  await writeFile('output/private/shared-result.json', JSON.stringify(record, null, 2))
  console.log('Playground download, Studio reuse and removal verified', record)
} catch (e) {
  await page?.screenshot({ path: 'output/private/shared-failure.png' }).catch(() => {})
  throw e
} finally {
  await browser.close()
}
