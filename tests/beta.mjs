import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { preview } from 'vite'
import { chromium } from 'playwright'
import { browserOptions } from './browser-options.mjs'
import { paths } from '../src/core.ts'
import models from '../src/assist/models.json' with { type: 'json' }
import pkg from '../package.json' with { type: 'json' }
import { pageHeaders, studioHeaders } from '../scripts/headers.ts'

const port = 4894
const base = 'http://127.0.0.1:' + port
const out = 'output/playwright/beta'
await mkdir(out, { recursive: true })
const server = await preview({ preview: { host: '127.0.0.1', port, strictPort: true } })
let browser
const pending = Promise.withResolvers()
try {
  for (const path of ['/', ...Object.values(paths), '/studio/index.html']) {
    const response = await fetch(base + path, { redirect: 'error' })
    assert.equal(response.status, 200, path)
    const studio = path.startsWith('/studio/')
    for (const [name, value] of Object.entries(studio ? studioHeaders : pageHeaders)) {
      assert.equal(response.headers.get(name), value, path + ' ' + name)
    }
    const html = await response.text()
    if (!studio) {
      assert(html.includes('name="modiff-version" content="' + pkg.version + '"'))
      assert(html.includes('name="robots" content="noindex"'))
    }
  }
  browser = await chromium.launch(browserOptions())
  const page = await browser.newPage({ serviceWorkers: 'block' })
  page.setDefaultTimeout(15000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('websocket', () => errors.push('Unexpected socket'))
  await page.addInitScript(() => Object.defineProperty(navigator, 'gpu', { value: undefined }))
  let consent = false
  const requests = []
  const depth = models.depth
  const approved = Object.keys(depth.sha256).map(
    (file) => 'https://huggingface.co/' + depth.id + '/resolve/' + depth.revision + '/' + file,
  )
  await page.context().route('**/*', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.origin === base || url.protocol === 'data:') return route.continue()
    if (!consent || request.method() !== 'GET' || !approved.includes(url.href)) {
      errors.push('Unexpected external request to ' + url.origin)
    } else {
      // Hold the real worker at its first model fetch. No bytes leave this machine.
      requests.push(url.pathname)
      await pending.promise
    }
    await route.abort().catch(() => {})
  })
  await page.goto(base + paths.playground)
  const button = (name) => page.getByRole('button', { name, exact: true })
  const help = page.getByRole('dialog', { name: 'MoDiff Web beta' })
  for (const width of [1440, 1024, 901, 768, 320]) {
    await page.setViewportSize({ width, height: width < 900 ? 640 : 900 })
    await button('About this beta').click()
    await help.getByText('Version ' + pkg.version, { exact: true }).waitFor()
    await help.locator('img').evaluate((el) => el.decode())
    assert(await help.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), 'Help overflow at ' + width)
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Overflow at ' + width)
    if (width === 1440 || width === 320) await page.screenshot({ path: out + '/welcome-' + width + '.png' })
    await page.keyboard.press('Escape')
    await help.waitFor({ state: 'hidden' })
    assert(await button('About this beta').evaluate((el) => document.activeElement === el))
  }
  await page.setViewportSize({ width: 1280, height: 900 })
  const prompt = page.getByRole('textbox', { name: 'Prompt', exact: true })
  const draft = 'A lantern beside a lake'
  await prompt.fill(draft)
  const image = await page.locator('.hero').getAttribute('src')
  await button('Predict depth').click()
  await button('Run on device').waitFor()
  assert.deepEqual(errors, [])
  assert.equal(requests.length, 0)
  consent = true
  const first = page.waitForRequest((req) => approved.includes(req.url()))
  await button('Run on device').click()
  await first
  await button('Stop tool').click()
  await page.getByText('Stopped. Your image and prompt are unchanged.', { exact: true }).waitFor()
  pending.resolve()
  assert(requests.length > 0)
  await page.keyboard.press('Escape')
  assert.equal(await prompt.inputValue(), draft)
  assert.equal(await page.locator('.hero').getAttribute('src'), image)
  await page.context().setOffline(true)
  await button('Predict depth').click()
  await button('Run on device').waitFor()
  await page.keyboard.press('Escape')
  await prompt.fill(draft + ' at night')
  assert.equal(await prompt.inputValue(), draft + ' at night')
  assert.deepEqual(errors, [])
  console.log(
    'Beta passed direct routes, headers, keyboard, 320–1440px, worker cancellation and loaded offline editing.',
  )
} finally {
  pending.resolve()
  await browser?.close()
  await server.close()
}
