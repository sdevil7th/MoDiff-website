// Exercise the published shell and native dialog. Chromium's real clipboard is never accessed.
import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { chromium } from 'playwright'
import { preview } from 'vite'
import pkg from '../package.json' with { type: 'json' }
import { browserOptions } from './browser-options.mjs'

const port = 4896
const base = 'http://127.0.0.1:' + port
const out = 'output/playwright/beta-feedback/'
await mkdir(out, { recursive: true })
const server = await preview({
  build: { outDir: process.env.MODIFF_UI_DIST || 'dist' },
  preview: { host: '127.0.0.1', port, strictPort: true },
})
let browser, page
try {
  browser = await chromium.launch(browserOptions())
  page = await browser.newPage({
    viewport: { width: 1440, height: 940 },
    acceptDownloads: true,
    serviceWorkers: 'block',
  })
  page.setDefaultTimeout(12000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('websocket', () => errors.push('Unexpected socket'))
  page.on('worker', () => errors.push('Unexpected worker'))
  let writing = false
  await page.context().route('**/*', (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (['blob:', 'data:'].includes(url.protocol)) return route.continue()
    if (
      writing ||
      url.origin !== base ||
      url.search ||
      request.method() !== 'GET' ||
      url.pathname.includes('.worker-')
    ) {
      errors.push('Unexpected request during ' + (writing ? 'drafting' : 'startup'))
      return route.abort()
    }
    return route.continue()
  })
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'gpu', { value: undefined })
    window.testClipboard = { writes: [], denied: false }
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        async writeText(value) {
          if (window.testClipboard.denied) throw new DOMException('Clipboard unavailable', 'NotAllowedError')
          window.testClipboard.writes.push(value)
        },
      },
    })
  })
  const writes = () => page.evaluate(() => window.testClipboard.writes)
  const about = page.getByRole('button', { name: 'About this beta', exact: true })
  const help = page.getByRole('dialog', { name: 'MoDiff Web beta', exact: true })
  const dialog = page.getByRole('dialog', { name: 'Beta feedback', exact: true })
  const topic = dialog.getByRole('combobox', { name: 'Topic' })
  const button = (name) => dialog.getByRole('button', { name, exact: true })
  const field = (name) => dialog.getByRole('textbox', { name, exact: true })
  const steps = field('Steps to reproduce')
  const actual = field('Actual result')
  const expected = field('Expected result')
  const draft = field('Feedback draft')
  const prompt = page.getByRole('textbox', { name: 'Prompt', exact: true })
  const open = async () => {
    await about.press('Enter')
    await help.locator('img').evaluate((img) => img.decode())
    await help.getByRole('button', { name: 'Beta feedback', exact: true }).press('Enter')
    await dialog.waitFor()
    assert.equal(await topic.inputValue(), 'Studio')
    for (const entry of [steps, expected, actual]) assert.equal(await entry.inputValue(), '')
    assert(await button('Review draft').isDisabled())
  }
  const capture = async (name) => {
    assert(
      await dialog.evaluate(
        (d) => d.scrollWidth <= d.clientWidth && d.getBoundingClientRect().width <= innerWidth,
      ),
    )
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await page.screenshot({ path: out + name + '.png', animations: 'disabled' })
  }
  await page.goto(base + '/playground/')
  await page.locator('.hero').evaluate((img) => img.decode())
  const privatePrompt = 'An origami fox in a bamboo forest'
  await prompt.fill(privatePrompt)
  await open()
  await page.evaluate(() => document.fonts.ready)
  writing = true
  await topic.selectOption('Library')
  await topic.press('Tab')
  assert(await steps.evaluate((el) => document.activeElement === el))
  await steps.fill('   ')
  assert(await button('Review draft').isDisabled())
  const reproduction = '1. Open Library\n2. Select a saved image'
  const wanted = 'Show the larger preview.'
  const received = 'The preview stayed small.'
  await steps.fill(reproduction)
  await expected.fill(wanted)
  await actual.fill(received)
  assert(await button('Review draft').isEnabled())
  await capture('desktop')
  await button('Review draft').press('Enter')
  const report = [
    'MoDiff Web ' + pkg.version,
    'Topic\nLibrary',
    'Steps to reproduce\n' + reproduction,
    'Expected result\n' + wanted,
    'Actual result\n' + received,
  ].join('\n\n')
  assert.equal(await draft.inputValue(), report)
  assert(await draft.evaluate((el) => el.readOnly))
  assert.deepEqual(await writes(), [])
  await capture('desktop-review')
  await button('Copy draft').press('Enter')
  await dialog.getByText('Draft copied.', { exact: true }).waitFor()
  assert.deepEqual(await writes(), [report])

  await page.setViewportSize({ width: 320, height: 740 })
  await button('Edit').click()
  assert.equal(await steps.inputValue(), reproduction)
  assert.equal(await expected.inputValue(), wanted)
  const revision = 'The preview stayed small after resizing.'
  await actual.fill(revision)
  assert(await button('Review draft').isEnabled())
  await capture('mobile')
  await button('Review draft').click()
  const revised = report.replace(received, revision)
  assert.equal(await draft.inputValue(), revised)
  await page.evaluate(() => {
    window.testClipboard.denied = true
  })
  await button('Copy draft').click()
  await dialog.getByText('Copy the selected text manually.', { exact: true }).waitFor()
  assert(
    await draft.evaluate(
      (el) => document.activeElement === el && el.selectionStart === 0 && el.selectionEnd === el.value.length,
    ),
  )
  await capture('mobile-review')
  const [file] = await Promise.all([page.waitForEvent('download'), button('Save TXT').click()])
  assert.equal(file.suggestedFilename(), 'modiff-beta-feedback.txt')
  assert.equal(await readFile(await file.path(), 'utf8'), revised)
  await file.delete()
  assert.deepEqual(await writes(), [report])
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  assert.equal(await prompt.inputValue(), privatePrompt)
  if (await help.isVisible()) await page.keyboard.press('Escape')
  await open()
  await button('Close').click()
  await dialog.waitFor({ state: 'hidden' })
  const storage = await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))
  for (const text of [wanted, received, revision]) assert(!storage.includes(text))
  assert.equal(await prompt.inputValue(), privatePrompt)
  assert.deepEqual(errors, [])
  console.log(
    'Beta feedback passed local review, edit, keyboard, clipboard fallback, TXT, draft clearing and 320 px layout.',
  )
} catch (error) {
  await page?.screenshot({ path: out + 'failure.png' }).catch(() => {})
  throw error
} finally {
  await browser?.close()
  server.httpServer.close()
}
