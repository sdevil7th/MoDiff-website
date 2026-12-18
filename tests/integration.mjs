// Production round trip without downloading a model or starting a backend.
import assert from 'node:assert/strict'
import { isInvite } from './built-edition.mjs'
import fs from 'node:fs/promises'
import { preview } from 'vite'
import { chromium } from 'playwright'
import { browserOptions, buildId } from './browser-options.mjs'

const port = 4825
const base = 'http://127.0.0.1:' + port
const out = 'output/playwright/'
await fs.mkdir(out, { recursive: true })
const server = await preview({ preview: { host: '127.0.0.1', port, strictPort: true } })
let browser, page
try {
  browser = await chromium.launch(browserOptions())
  page = await browser.newPage({ viewport: { width: 1440, height: 925 }, acceptDownloads: true })
  page.setDefaultTimeout(30000)
  page.on('requestfailed', (req) => {
    if (['script', 'document'].includes(req.resourceType()))
      console.warn('Failed resource', new URL(req.url()).pathname, req.failure()?.errorText)
  })
  const errors = []
  page.on('pageerror', (e) => {
    console.error('Page error', e.message)
    errors.push(e.message)
  })
  page.on('request', (r) => {
    const u = new URL(r.url())
    if (['blob:', 'data:'].includes(u.protocol)) return
    if (u.origin !== base || r.method() !== 'GET' || /\.worker-|\.wasm$/.test(u.pathname)) errors.push(u.pathname)
  })
  const button = (name) => page.getByRole('button', { name, exact: true })
  const go = (name) => page.getByRole('link', { name, exact: true }).first().click()
  const frame = page.frameLocator('iframe')
  const source = frame
    .locator('.react-flow__node')
    .filter({ hasText: 'Media Input' })
    .locator('img[src^="blob:"]')
    .first()
  const capture = (id) => page.screenshot({ path: out + id + '.png', fullPage: true })
  async function responsive(name) {
    for (const width of [320, 390, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 860 })
      const actual = await page.evaluate(() => document.documentElement.scrollWidth)
      assert(actual <= width, name + ': ' + actual + ' > ' + width)
      if ([390, 1440].includes(width)) await capture(name + width)
    }
  }
  async function size(img) {
    return img.evaluate(async (el) => {
      await el.decode()
      return [el.naturalWidth, el.naturalHeight]
    })
  }
  async function exportGraph() {
    await button('Export draft').click()
    assert(await button('PNG with draft').isDisabled())
    const [file] = await Promise.all([page.waitForEvent('download'), button('Download workflow').click()])
    const pkg = JSON.parse(await fs.readFile(await file.path(), 'utf8'))
    assert.equal(pkg.manifest.packageType, 'modiff-workflow-share')
    assert.deepEqual(pkg.graph.nodes[0].data.params.file.value, [])
    assert.equal(pkg.graph.edges.length, 2)
    return {
      nodes: pkg.graph.nodes.map(({ id, position, data }) => [id, position, data.action]),
      edges: pkg.graph.edges.map(({ source, sourceHandle, target, targetHandle }) => [
        source,
        sourceHandle,
        target,
        targetHandle,
      ]),
    }
  }
  await page.goto(base)
  await frame.getByRole('button', { name: /^Text to image/ }).waitFor()
  // A cancelled download still needs a usable Remove control. No network IO.
  await page.evaluate(async () => {
    const cache = await caches.open('modiff-assist-caption-v1')
    await cache.put('/incomplete-file', new Response('test'))
  })
  await go('Models')
  await page.getByRole('heading', { name: 'Complete workflows' }).waitFor()
  assert.equal(await page.locator('.model-card').count(), isInvite ? 12 : 13)
  for (const [title, model] of [
    ['Text to video', 'Wan 2.1 T2V 1.3B'],
    ['Text to music', 'ACE-Step 1.5 XL Turbo'],
    ...(isInvite ? [] : [['Image editing', 'Qwen-Image 2.1 Turbo']]),
  ]) {
    const card = page.locator('.model-card').filter({ has: page.getByRole('heading', { name: title, exact: true }) })
    assert((await card.innerText()).includes(model))
    assert.equal(await card.getByRole('link', { name: 'Open Studio' }).getAttribute('href'), '/app/')
  }
  await page.getByText('Partial download', { exact: true }).waitFor({ timeout: 4000 })
  await button('Remove SmolVLM 256M Instruct').click()
  await button('Remove model').click()
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  assert.equal(await page.evaluate(() => caches.has('modiff-assist-caption-v1')), false)
  if (process.argv.includes('--expect-gpu-guard')) {
    await page.getByText(/GPU tools are paused after a GPU reset/).waitFor()
    await button('Open upscaler').click()
    assert(await button('Upscale 2×').isDisabled())
    await page.keyboard.press('Escape')
  }
  await responsive('models')
  await go('Playground')
  await button('Describe image').click()
  await button('Run on device').waitFor()
  await page.keyboard.press('Escape')
  const png = await page.evaluate(() => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 256, height: 128 })
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = '#196294'
    ctx.fillRect(0, 0, 256, 128)
    ctx.fillStyle = '#ffd923'
    ctx.fillRect(40, 20, 60, 80)
    return canvas.toDataURL('image/png').split(',')[1]
  })
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), button('Open PNG').click()])
  await chooser.setFiles({ name: 'test.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') })
  await page.getByRole('heading', { name: 'Imported image' }).waitFor()
  await button('Edit image').click()
  await button('Rotate right').click()
  await page.getByLabel('Width (px)').fill('160')
  await button('Apply edits').click()
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  assert.deepEqual(await size(page.locator('.hero')), [160, 320])
  await button('Save to Library').click()
  await page.getByLabel('Title', { exact: true }).fill('Saved fixture')
  await page.getByLabel('Prompt for reuse').fill('A small saffron rectangle')
  await button('Save image').click()
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  await go('Library')
  await page.reload()
  const saved = button('Open Saved fixture in Playground')
  await saved.waitFor()
  await responsive('library')
  await saved.click()
  assert.equal(await page.getByLabel('Prompt', { exact: true }).inputValue(), 'A small saffron rectangle')
  await button('Use in Studio').click()
  await page.getByText(/Image added to a new workflow/).waitFor()
  assert.deepEqual(await size(source), [160, 320])
  await frame.getByText('Preparing workflow', { exact: true }).waitFor({ state: 'hidden' })
  await frame.locator('.react-flow__edge').nth(1).waitFor({ state: 'attached' })
  const previous = await exportGraph()
  await button('Generate').click()
  const enlarged = page.locator('.panel-picture img')
  assert((await enlarged.boundingBox()).height >= 140, 'Local results need a large preview in the Studio panel')
  await button('Save to Library').click()
  assert.equal(await page.getByLabel('Prompt for reuse').inputValue(), 'A small saffron rectangle')
  await button('Cancel').click()
  await button('View selected image').click()
  assert.deepEqual(await size(page.locator('.expanded')), [160, 320])
  await page.keyboard.press('Escape')
  await button('Close generator').click()
  await go('Examples')
  await page.locator('.gallery-item button').first().click()
  await button('Use in Studio').click()
  await button('Replace image').waitFor()
  await capture('replace')
  await page.keyboard.press('Escape')
  assert.deepEqual(await size(source), [160, 320])
  await go('Playground')
  await button('Use in Studio').click()
  await button('Replace image').click()
  await page.getByText(/Image added to Media Input/).waitFor()
  assert.deepEqual(await size(source), [2592, 1728])
  assert.deepEqual(await exportGraph(), previous)
  await frame.locator('.react-flow__pane').click({ position: { x: 30, y: 40 } })
  await page.keyboard.press('ControlOrMeta+z')
  await source.evaluate((el) => el.decode())
  assert.deepEqual(await size(source), [160, 320])
  assert.deepEqual(await exportGraph(), previous)
  assert.deepEqual(errors, [])
  console.log(
    'Passed offline consent, edit, Library reload, Studio insert, cancel, replace, Undo, graph and responsive checks.',
    buildId(),
  )
} catch (e) {
  await page?.screenshot({ path: out + 'integration-error.png' }).catch(() => {})
  throw e
} finally {
  await browser?.close()
  server.httpServer.close()
}
