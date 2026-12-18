import { build } from 'vite'
import react from '@vitejs/plugin-react'
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import fs from 'node:fs/promises'
import { createHash } from 'node:crypto'

// Exercise real IndexedDB, Blob, Canvas, generated package code and input events.
// The integration suite separately covers the app navigation and Studio transport.
const built = await build({
  configFile: false,
  logLevel: 'error',
  plugins: [react()],
  build: {
    target: 'es2022',
    write: false,
    rolldownOptions: { input: 'tests/libraryHarness.tsx' },
  },
})
const files = new Map()
let html =
  '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><link rel="icon" href="data:,"><div id="root"></div>'
for (const f of built.output) {
  files.set('/' + f.fileName, f.type === 'chunk' ? f.code : f.source)
  if (f.isEntry) html += '<script type="module" src="/' + f.fileName + '"></script>'
  if (f.fileName.endsWith('.css')) html += '<link rel="stylesheet" href="/' + f.fileName + '">'
}
const server = createServer(({ url }, response) => {
  if (url === '/') response.writeHead(200, { 'Content-Type': 'text/html' }).end(html)
  else if (files.has(url))
    response
      .writeHead(200, { 'Content-Type': url.endsWith('.css') ? 'text/css' : 'text/javascript' })
      .end(files.get(url))
  else response.writeHead(404).end()
})
const errors = []
const browser = await chromium.launch({
  channel: process.env.PLAYWRIGHT_CHANNEL || 'chrome',
  chromiumSandbox: true,
})
server.listen(4811, '127.0.0.1')
try {
  await once(server, 'listening')
  const base = 'http://127.0.0.1:4811'
  const context = await browser.newContext({ acceptDownloads: true })
  context.setDefaultTimeout(8000)
  context.on('page', (p) => {
    p.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text())
    })
    p.on('pageerror', (e) => errors.push(e.message))
  })
  await context.route('**/*', (route) => {
    const u = new URL(route.request().url())
    if (u.origin === base || ['blob:', 'data:'].includes(u.protocol)) return route.continue()
    errors.push('Unexpected external request')
    return route.abort()
  })
  const page = await context.newPage()
  const output = 'output/playwright/library'
  await fs.mkdir(output, { recursive: true })
  const button = (name, tab = page) => tab.getByRole('button', { name, exact: true })
  const heading = (name) => page.getByRole('heading', { name, exact: true })
  const picture = page.getByRole('img', { name: 'Current picture' })
  const prompt = page.getByLabel('Prompt for reuse')
  const auto = page.getByLabel('Auto-save new results')
  const image = async () =>
    picture.evaluate(async (img) => {
      await img.decode()
      const canvas = document.createElement('canvas')
      canvas.width = img.naturalWidth
      canvas.height = img.naturalHeight
      const ctx = canvas.getContext('2d')
      ctx.drawImage(img, 0, 0)
      const px = (x, y) => [...ctx.getImageData(x, y, 1, 1).data]
      return [
        canvas.width,
        canvas.height,
        px(2, 2),
        px(canvas.width - 3, 2),
        px(2, canvas.height - 3),
        px(canvas.width - 3, canvas.height - 3),
      ]
    })
  const sha = async (url) =>
    page.evaluate(async (address) => {
      const digest = await crypto.subtle.digest('SHA-256', await (await fetch(address)).arrayBuffer())
      return Array.from(new Uint8Array(digest), (x) => x.toString(16).padStart(2, '0')).join('')
    }, url)
  const snap = async (name) => {
    const fit = await page.evaluate(() =>
      [document.documentElement, document.querySelector('dialog')]
        .filter(Boolean)
        .every((el) => el.scrollWidth <= el.clientWidth + 1),
    )
    assert(fit, 'Horizontal overflow on ' + name)
    await page.screenshot({ path: output + '/' + name + '.png', fullPage: true })
  }
  await page.goto(base)
  await heading('Keep your favorite images here').waitFor()
  assert.equal(await page.getByRole('link', { name: 'Open Playground' }).getAttribute('href'), '/playground/')
  assert(!(await auto.isChecked()))
  const source = await image()
  const original = await sha(await picture.getAttribute('src'))
  const chooseFile = async (buffer) => {
    const chosen = page.waitForEvent('filechooser')
    await button('Open PNG').click()
    await (await chosen).setFiles({ name: 'source.png', mimeType: 'image/png', buffer })
  }
  await chooseFile(Buffer.from('not an image'))
  await heading('Could not open image').waitFor()
  await button('Dismiss').click()
  assert.deepEqual(await image(), source)
  await button('New result').click()
  await button('Save to Library').click()
  await button('Cancel').click()
  await page.reload()
  await heading('Keep your favorite images here').waitFor()
  await button('Save to Library').click()
  await page.getByLabel('Title').fill('Saved fixture')
  await prompt.fill('Updated prompt')
  await button('Save image').click()
  await heading('Saved fixture').waitFor()
  await page.reload()
  await heading('Saved fixture').waitFor()
  await page.getByText(/Seed 0/).waitFor()
  const saved = page.getByRole('img', { name: 'Saved fixture' })
  await saved.evaluate((el) => el.decode())
  assert.equal(await sha(await saved.getAttribute('src')), original)
  const downloading = page.waitForEvent('download')
  await button('Download PNG').click()
  const download = await downloading
  const bytes = await fs.readFile(await download.path())
  assert.equal(createHash('sha256').update(bytes).digest('hex'), original)
  await button('Use in Studio').click()
  assert.equal(await page.locator('#sent').textContent(), String(bytes.length))
  await button('Open Saved fixture in Playground').click()
  assert.equal(await page.locator('#draft').textContent(), 'Updated prompt')
  await page.getByLabel('Search saved images').fill('missing')
  await page.getByText('No saved images match your search.').waitFor()
  await page.getByLabel('Search saved images').fill('')
  const other = await context.newPage()
  await other.goto(base)
  await button('Edit saved details', other).click()
  await button('Edit saved details').click()
  await button('Restore original prompt').click()
  assert.equal(await prompt.inputValue(), 'Original prompt')
  await prompt.fill('Revised user prompt')
  await button('Save changes').click()
  // Wait for the committed card, since the editor already contains the text.
  await page.locator('.lib-meta p').filter({ hasText: 'Revised user prompt' }).waitFor()
  await button('Save changes', other).click()
  await other.getByRole('alert').filter({ hasText: 'another tab' }).waitFor()
  await other.close()
  await page.reload()
  await page.getByText('Revised user prompt').waitFor()
  await button('Remove from Library').click()
  await button('Cancel').click()
  await heading('Saved fixture').waitFor()
  await button('Remove from Library').click()
  await button('Delete image').click()
  await heading('Keep your favorite images here').waitFor()
  await auto.check()
  await page.reload()
  await heading('Keep your favorite images here').waitFor()
  assert(await auto.isChecked())
  await button('New result').click()
  await heading('Original picture').waitFor()
  await button('Edit image').click()
  await button('Rotate right').click()
  await page.getByLabel('Width (px)').fill('10000')
  assert(await button('Apply edits').isDisabled())
  await button('Cancel').click()
  assert.deepEqual(await image(), source)
  await button('Edit image').click()
  await button('Rotate right').click()
  await button('Flip horizontal').click()
  await page.getByLabel('Width (px)').fill('160')
  assert.equal(await page.getByLabel('Height (px)').inputValue(), '320')
  await snap('edit')
  await button('Apply edits').click()
  await heading('Edited image').waitFor()
  assert.deepEqual(await image(), [160, 320, source[2], source[4], source[3], source[5]])
  await snap('library')
  await auto.uncheck()
  await page.reload()
  await heading('Edited image').waitFor()
  assert.equal(await page.locator('.lib-grid article').count(), 2)
  await page.setViewportSize({ width: 320, height: 720 })
  await snap('mobile-library')
  await button('Edit image').click()
  await page.getByLabel('Crop ratio').selectOption({ label: 'Square' })
  await page.getByRole('slider', { name: 'Crop X' }).press('End')
  await page.getByRole('slider', { name: 'Grayscale' }).scrollIntoViewIfNeeded()
  await page.getByRole('slider', { name: 'Grayscale' }).press('End')
  await snap('mobile-edit')
  await button('Apply edits').click()
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  const gray = await image()
  assert.deepEqual(gray.slice(0, 2), [320, 320])
  assert(gray[2][0] > 100 && gray[2][0] === gray[2][1] && gray[2][1] === gray[2][2])
  assert.equal(gray[5][3], 0)
  await chooseFile(bytes)
  await page.waitForFunction(() => !document.querySelector('#draft')?.textContent)
  assert.deepEqual(await image(), source)
  assert.equal(await sha(await picture.getAttribute('src')), original)
  assert.equal(await page.locator('.lib-grid article').count(), 2)
  await page.addInitScript(() => Object.defineProperty(globalThis, 'indexedDB', { value: undefined }))
  await page.reload()
  await page.getByRole('alert').filter({ hasText: 'needs browser storage' }).waitFor()
  assert.deepEqual(errors, [])
  console.log(
    'Library passed manual and opt-in saves, byte-exact restore/download, stale edits, delete, PNG transfer, real canvas transforms, filters, cancel, narrow layout and denied storage.',
  )
} finally {
  await browser.close()
  server.close()
}
