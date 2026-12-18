// Real HTTPS transfer, cancellation, retry, then editing without model access.
import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { chromium } from 'playwright'
import { browserOptions, buildId } from './browser-options.mjs'
import { hosted, protect } from './private-origin.mjs'
import models from '../src/assist/models.json' with { type: 'json' }

assert(hosted, 'Use private-run.mjs')
const browser = await chromium.launch(browserOptions())
try {
  const context = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 1280, height: 920 } })
  const finish = await protect(context, 'cancel')
  const page = await context.newPage()
  const errors = []
  const requests = []
  const record = { build: buildId(), platform: process.platform, browser: browser.version() }
  const root = 'https://huggingface.co/' + models.depth.id + '/resolve/' + models.depth.revision + '/'
  let consent = false
  context.on('request', (req) => {
    const url = new URL(req.url())
    if (url.origin === hosted || ['data:', 'blob:'].includes(url.protocol)) return
    let original = req
    while (original.redirectedFrom()) original = original.redirectedFrom()
    const allowedHost = url.hostname === 'huggingface.co' || url.hostname.endsWith('.hf.co')
    if (
      !consent ||
      !allowedHost ||
      req.method() !== 'GET' ||
      url.protocol !== 'https:' ||
      !original.url().startsWith(root) ||
      !Object.hasOwn(models.depth.sha256, original.url().slice(root.length))
    )
      errors.push('Unexpected request ' + url.origin)
    requests.push(req)
  })
  page.on('pageerror', (e) => errors.push(e.name))
  const button = (name) => page.getByRole('button', { name, exact: true })
  await page.goto(hosted + '/playground/')
  const prompt = page.getByRole('textbox', { name: 'Prompt', exact: true })
  const draft = 'A bright green canoe'
  await prompt.fill(draft)
  await prompt.blur()
  const image = await page.locator('.hero').getAttribute('src')
  await button('Predict depth').click()
  await button('Run on device').waitFor()
  assert.equal(requests.length, 0)
  consent = true
  const started = context.waitForEvent('request', {
    predicate: (req) => req.url().startsWith(root) && req.url().includes('.onnx'),
    timeout: 90000,
  })
  await button('Run on device').click()
  const transfer = await started
  await button('Stop tool').click()
  await page.getByText('Stopped. Your image and prompt are unchanged.', { exact: true }).waitFor()
  await page.keyboard.press('Escape')
  assert.equal(await prompt.inputValue(), draft)
  assert.equal(await page.locator('.hero').getAttribute('src'), image)
  record.stoppedAfterWeightRequest = true
  record.approvedRedirects = requests.filter((r) => r.redirectedFrom()).length
  await button('Predict depth').click()
  await button('Run on device').click()
  const result = page.locator('.map-result')
  await result.waitFor({ timeout: 150000 })
  record.depth = await result.evaluate(async (img) => {
    await img.decode()
    return [img.naturalWidth, img.naturalHeight]
  })
  assert(record.depth.every((x) => x > 0))
  assert(requests.filter((r) => r.url() === transfer.url()).length >= 2)
  await button('Close').click()
  await context.setOffline(true)
  await prompt.fill(draft + ' at dusk')
  assert.equal(await prompt.inputValue(), draft + ' at dusk')
  await context.setOffline(false)
  record.offlineEdit = true
  assert.deepEqual(errors, [])
  await finish()
  await writeFile('output/private/cancel-result.json', JSON.stringify(record, null, 2))
  console.log('Stop, retained input, live retry and offline editing passed', record)
} finally {
  await browser.close()
}
