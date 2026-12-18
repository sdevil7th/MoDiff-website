// Preview and dev UI regression. Simulate only GPU absence and file metadata. Running
// a worker, requesting a remote URL or downloading a model fails the test.
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { chromium } from 'playwright'
import { preview } from 'vite'
import { browserOptions } from './browser-options.mjs'
import { ASSIST_MODELS, cacheName } from '../src/assist/protocol.ts'
import { MODEL } from '../src/generation/protocol.ts'
import { dev, checkSocket } from './dev-server.mjs'

const port = 4871
const base = dev?.origin || 'http://127.0.0.1:' + port
const output = (dev?.dir || 'output/playwright') + '/choose-run'
await mkdir(output, { recursive: true })
const server = dev ? null : await preview({
  build: { outDir: process.env.MODIFF_UI_DIST || 'dist' },
  preview: { host: '127.0.0.1', port, strictPort: true },
})
const errors = []
let browser, page
try {
  browser = await chromium.launch({ ...browserOptions(), args: ['--disable-gpu'] })
  for (const task of ['text_to_image', 'depth_estimation', 'image_to_text']) {
    const depth = task === 'depth_estimation'
    const caption = task === 'image_to_text'
    const model = caption ? ASSIST_MODELS.caption : depth ? ASSIST_MODELS.depth : MODEL
    page = await browser.newPage({ viewport: { width: 1600, height: 1040 }, serviceWorkers: 'block' })
    page.setDefaultTimeout(15000)
    await page.addInitScript(() => Object.defineProperty(navigator, 'gpu', { value: undefined }))
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('worker', () => errors.push('Unexpected worker'))
    checkSocket(page, errors)
    await page.route('**/*', (route) => {
      const req = route.request()
      const url = new URL(req.url())
      if (['data:', 'blob:'].includes(url.protocol)) return route.continue()
      if (url.origin !== base || req.method() !== 'GET' || /\.worker-|\.wasm$/.test(url.pathname)) {
        errors.push('Unexpected request to ' + url.origin)
        return route.abort()
      }
      return route.continue()
    })
    const snap = (name) =>
      page.screenshot({ path: output + '/' + task + '-' + name + '.png', animations: 'disabled' })
    const frame = page.frameLocator('iframe')
    const nodes = frame.locator('.react-flow__node')
    const button = (root, name) => root.getByRole('button', { name, exact: true })
    const run = frame.getByTestId('studio-run')
    const open = button(nodes, 'Choose model').first()
    const picker = frame.getByRole('dialog', { name: 'Choose model', exact: true })
    const filter = (name) => button(picker, name).click()
    const option = picker.getByTestId('browser-model')
    const select = option.getByRole('button').first()
    const empty = picker.getByText(/No complete download for this task/)
    const search = picker.getByPlaceholder('Search by model or repository')
    const review = page.getByRole('dialog', { name: 'Run in browser' })
    await page.goto(base + '/app/')
    if (depth || caption) await frame.getByText('Runs in browser', { exact: true }).click()
    await frame.getByTestId('workflow-task-' + task).click()
    await open.waitFor()
    await frame.getByText('Preparing workflow', { exact: true }).waitFor({ state: 'hidden' })
    assert.equal(await nodes.count(), caption ? 3 : 4)
    assert(await run.isDisabled())
    await open.click()
    await option.getByText(model.name, { exact: true }).waitFor()
    const desktop = picker.getByText('Desktop only · catalog', { exact: true })
    await desktop.waitFor()
    await filter('Desktop only')
    assert.equal(await option.count(), 0)
    await desktop.waitFor()
    await filter('Downloaded')
    await empty.waitFor()
    assert.equal(await desktop.count(), 0)
    await filter('Browse browser models')
    await search.fill('no matching model')
    await picker.getByText('No browser model matches this search.').waitFor()
    await search.fill(model.id)
    await option.getByText(model.name, { exact: true }).waitFor()
    if (!depth && !caption) {
      assert(await select.isDisabled())
      assert.match(await option.locator('p').innerText(), /GPU|browser|device|driver|support/i)
      await snap('no-webgpu')
      await page.keyboard.press('Escape')
      await picker.waitFor({ state: 'hidden' })
      assert(await run.isDisabled())
      await page.close()
      continue
    }

    // Synthetic metadata exercises the picker refresh. No fake file is ever
    // used for inference, and all entries are removed before reviewing Run.
    const name = cacheName(caption ? 'caption' : 'depth')
    const urls = Object.keys(model.sha256).map(
      (key) => 'https://huggingface.co/' + model.id + '/resolve/' + model.revision + '/' + key,
    )
    const put = async (keys) =>
      page.evaluate(
        async ({ name, keys }) => {
          const cache = await caches.open(name)
          for (const url of keys)
            await cache.put(url, new Response('test', { headers: { 'Content-Length': '4' } }))
        },
        { name, keys },
      )
    // A missing chat template is valid for SmolVLM. Require a weight file.
    const weight = urls.find((url) => url.endsWith('.onnx'))
    assert(weight)
    await put(urls.filter((url) => url !== weight && !url.endsWith('/chat_template.json')))
    await filter('Refresh storage')
    await option.getByText(/Partial download/).waitFor()
    await filter('Downloaded')
    await empty.waitFor()
    await put([weight])
    await filter('Refresh storage')
    await option.getByText(/Downloaded ·/).waitFor()
    await snap('downloaded')
    assert(await page.evaluate((key) => caches.delete(key), name))
    await filter('Refresh storage')
    await empty.waitFor()
    await filter('Browser compatible')
    await select.click()
    await picker.waitFor({ state: 'hidden' })
    const source = nodes.locator('input[type="file"][aria-label="Source PNG"]')
    await source.waitFor({ state: 'attached' })
    const missing = async () => {
      await run.click()
      await review
        .getByRole('alert')
        .filter({ hasText: /Choose a PNG in Media Input first/ })
        .waitFor()
      assert.equal(await button(review, 'Run on device').count(), 0)
      await button(review, 'Back to Studio').click()
      await review.waitFor({ state: 'hidden' })
    }
    await missing()
    if (caption) {
      const question = nodes.getByLabel('Caption prompt', { exact: true })
      const limit = nodes.getByLabel('Max new tokens', { exact: true })
      assert.equal(await question.inputValue(), 'Describe the image.')
      assert.equal(await limit.inputValue(), '256')
      await question.fill('What color is the sail?')
      await question.blur()
      await limit.fill('64')
      await limit.blur()
    }
    const buffer = Buffer.from(
      await page.evaluate(() => {
        const canvas = document.createElement('canvas')
        canvas.width = 96
        canvas.height = 72
        const ctx = canvas.getContext('2d')
        ctx.fillStyle = '#1b7791'
        ctx.fillRect(0, 0, 96, 72)
        return canvas.toDataURL('image/png').split(',')[1]
      }),
      'base64',
    )
    await button(frame, 'Fit workflow in view').click()
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), source.click()])
    await chooser.setFiles({ name: 'test.png', mimeType: 'image/png', buffer })
    const image = nodes.locator('img[alt="Source PNG"]')
    assert.deepEqual(
      await image.evaluate(async (img) => {
        await img.decode()
        return [img.naturalWidth, img.naturalHeight]
      }),
      [96, 72],
    )

    // A request from a different origin, or from a same-origin window other
    // than the Studio frame, must never open the real consent dialog.
    await page.evaluate(async () => {
      const frame = document.querySelector('iframe').contentWindow
      const data = { type: 'modiff:review' }
      for (const [origin, source] of [
        ['https://example.invalid', frame],
        [location.origin, window],
      ]) {
        dispatchEvent(new MessageEvent('message', { data, origin, source }))
      }
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
    })
    assert.equal(await review.count(), 0)
    await run.click()
    await button(review, 'Run on device').waitFor()
    assert((await review.innerText()).includes(model.name))
    if (caption) {
      await review.getByText('What color is the sail?', { exact: true }).waitFor()
      await review.getByText(/Up to 64 new tokens/).waitFor()
    }
    await snap('review')
    await button(review, 'Cancel').click()
    await review.waitFor({ state: 'hidden' })
    await image.waitFor()
    assert(await run.isEnabled())
    await snap('after-cancel')

    await frame.getByTestId('topbar-save-workflow').click()
    const mine = button(frame, 'My workflows')
    if (!(await mine.isVisible())) await button(frame, 'Workflow library').click()
    await mine.click()
    await frame
      .getByRole('button', { name: caption ? /^Image to text/i : /^Depth estimation/i })
      .first()
      .waitFor()
    await button(frame, 'Workflow library').click()
    await page.reload()
    await source.waitFor({ state: 'attached' })
    assert.equal(await image.count(), 0)
    if (caption) {
      assert.equal(
        await nodes.getByLabel('Caption prompt', { exact: true }).inputValue(),
        'What color is the sail?',
      )
      assert.equal(await nodes.getByLabel('Max new tokens', { exact: true }).inputValue(), '64')
    }
    await missing()
    await open.click()
    assert.equal(await select.getAttribute('aria-pressed'), 'true')
    await button(option, 'Return to desktop settings').click()
    await picker.waitFor({ state: 'hidden' })
    assert(await run.isDisabled())
    assert.deepEqual(await page.evaluate(() => caches.keys()), [])
  }
  assert.deepEqual(errors, [])
  console.log(
    'Passed Studio filters, GPU fallback, cache refresh, depth and caption input and review, origin checks, cancellation, save and reload without model downloads.',
  )
} catch (error) {
  await page?.screenshot({ path: output + '/failure.png' }).catch(() => {})
  throw error
} finally {
  await browser?.close()
  await server?.close()
}
