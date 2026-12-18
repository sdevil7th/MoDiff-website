// Offline browser integration. Load the actual static app and module worker.
// Synthetic Hub failures and a disposable fake value stay inside this context.
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { browserOptions, buildId } from './browser-options.mjs'
import { ASSIST_MODELS } from '../src/assist/protocol.ts'
import { pageHeaders } from '../scripts/headers.ts'

const model = ASSIST_MODELS.suggest
const app = 'https://modiff.invalid'
const cdn = 'https://test.cdn.hf.co/model'
const root = 'https://huggingface.co/' + model.id + '/resolve/' + model.revision + '/'
const output = 'output/playwright/hub/'
const dist = process.env.MODIFF_UI_DIST || 'dist'
const fake = 'hf_' + 'a'.repeat(34)
const errors = []
const anonymous = new Set()
let retries = 0
let redirected = 0
let mode = 'gate'

const browser = await chromium.launch(browserOptions())
try {
  const ctx = await browser.newContext({ offline: true, serviceWorkers: 'block' })
  ctx.on('request', (req) => {
    if (req.url() === cdn) {
      redirected++
      if (req.headers().authorization) errors.push('Credentials sent to CDN')
    }
  })
  await ctx.route('**/*', async (route) => {
    const req = route.request()
    const url = new URL(req.url())
    const authorization = await req.headerValue('authorization')
    if (req.method() !== 'GET' || req.url().includes(fake)) errors.push('Unexpected request')
    if (url.origin === app) {
      if (authorization) errors.push('Credentials sent to app')
      if (url.pathname === '/frame')
        return route.fulfill({
          body: '<iframe width="1200" height="900" src="/playground/"></iframe>',
          contentType: 'text/html',
          headers: pageHeaders,
        })
      const asset = url.pathname === '/playground/' ? '/playground/index.html' : url.pathname
      if (!/^\/[\w./-]+$/.test(asset) || asset.includes('..')) return route.abort()
      return route.fulfill({ path: join(dist, asset), headers: pageHeaders })
    }
    if (req.url() === cdn) {
      if (authorization) errors.push('Redirect forwarded credentials')
      return route.abort()
    }
    if (!req.url().startsWith(root) || !Object.hasOwn(model.sha256, req.url().slice(root.length))) {
      errors.push('Unexpected destination')
      return route.abort()
    }
    const headers = {
      'Access-Control-Allow-Origin': app,
      'Access-Control-Expose-Headers': 'X-Error-Code',
      'X-Error-Code': mode === 'plain' ? 'RepoNotFound' : 'GatedRepo',
    }
    if (authorization) {
      if (authorization !== 'Bearer ' + fake || !anonymous.has(req.url())) errors.push('Unexpected authorization')
      retries++
      if (mode === 'redirect') return route.fulfill({ status: 302, headers: { ...headers, location: cdn } })
      if (mode === 'success') return route.fulfill({ status: 200, body: 'invalid file', headers })
      return route.fulfill({ status: 403, body: fake, headers })
    }
    anonymous.add(req.url())
    return route.fulfill({ status: 401, headers })
  })
  const page = await ctx.newPage()
  page.setDefaultTimeout(15000)
  page.on('pageerror', () => errors.push('Uncaught browser error'))
  page.on('console', (e) => {
    if (e.text().includes(fake)) errors.push('Leaked value')
  })

  const start = async (view) => {
    await view.getByRole('textbox', { name: 'Prompt', exact: true }).fill('A red sailboat')
    await view.getByRole('button', { name: 'Improve prompt' }).click()
    await view.getByRole('button', { name: 'Run on device' }).click()
  }
  const again = async () => {
    anonymous.clear()
    await page.getByRole('button', { name: 'Run on device' }).click()
  }
  const dialog = page.getByRole('dialog', { name: 'Hugging Face model access' })
  const enter = async () => {
    const field = dialog.getByLabel('Hugging Face read token')
    const confirm = dialog.getByRole('button', { name: 'Use for this run' })
    await field.waitFor()
    assert.equal(await field.getAttribute('type'), 'password')
    assert.equal(await field.getAttribute('autocomplete'), 'off')
    assert.equal(await field.inputValue(), '')
    assert.equal(
      await dialog.getByRole('link', { name: model.id }).getAttribute('href'),
      'https://huggingface.co/' + model.id,
    )
    assert(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth))
    await field.fill('invalid')
    assert(await confirm.isDisabled())
    await field.fill(fake)
    await confirm.click()
    await dialog.waitFor({ state: 'detached' })
  }
  const expectError = async (message) => {
    const alert = page.getByRole('alert')
    await alert.waitFor()
    const text = await alert.innerText()
    assert(!text.includes(fake))
    assert.match(text, message)
    assert.equal(await dialog.count(), 0)
    assert(
      !(await page.evaluate(
        (s) =>
          [document.body.textContent, JSON.stringify(localStorage), JSON.stringify(sessionStorage)].some((v) =>
            v.includes(s),
          ),
        fake,
      )),
    )
  }
  await page.goto(app + '/playground/')
  assert.equal(await dialog.count(), 0)
  await start(page)
  await dialog.waitFor()
  await page.screenshot({ path: output + 'challenge.png' })
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expectError(/gated model download cancelled/i)
  assert.equal(retries, 0)
  await again()
  await enter()
  await expectError(/Hugging Face denied access/)
  assert(retries > 0)
  const previous = retries
  mode = 'success'
  await again()
  await enter()
  await expectError(/integrity/)
  assert(retries > previous)
  mode = 'plain'
  await again()
  await expectError(/HTTP 401/)
  mode = 'redirect'
  await again()
  await enter()
  await expectError(/Hugging Face could not be reached/)
  assert(redirected > 0)
  mode = 'gate'
  const authorized = retries
  await page.goto(app + '/frame')
  const frame = page.frameLocator('iframe')
  await start(frame)
  const embedded = frame.getByRole('dialog', { name: 'Open MoDiff in its own tab' })
  await embedded.waitFor()
  assert.equal(await embedded.locator('input').count(), 0)
  await embedded.getByRole('button', { name: 'Cancel' }).click()
  assert.equal(retries, authorized)
  assert.deepEqual(errors, [])
  console.log(
    'Verified anonymous first, gated cancel, retry, denial, integrity, frame isolation',
    process.platform,
    browser.version(),
    buildId(dist),
  )
} finally {
  await browser.close()
}
