import { browserOptions } from './browser-options.mjs'
import { chromium } from 'playwright'
import { preview } from 'vite'
import fs from 'node:fs/promises'
import assert from 'node:assert/strict'
const port = 4784
const base = 'http://127.0.0.1:' + port
const server = await preview({ preview: { port, host: '127.0.0.1', strictPort: true } })
const output = 'output/playwright'
await fs.mkdir(output, { recursive: true })
let browser
try {
  browser = await chromium.launch(browserOptions())
  const requests = [],
    errors = []
  const page = await browser.newPage({ viewport: { width: 1440, height: 920 }, acceptDownloads: true })
  const watch = (p) => {
    p.on('pageerror', (e) => errors.push(e.message))
    p.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text().slice(0, 300))
    })
    p.on('request', (r) => {
      const u = new URL(r.url())
      if (
        !['blob:', 'data:'].includes(u.protocol) &&
        (u.origin !== base || u.pathname.includes('/runtime.worker-') || r.method() !== 'GET')
      )
        requests.push(u.pathname)
    })
    p.setDefaultTimeout(12000)
  }
  watch(page)
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async () => {
          throw Error('Clipboard denied')
        },
      },
    })
    // Keep normal CI free of GPU and network requirements. No pipeline is invoked.
    Object.defineProperty(navigator.storage, 'estimate', {
      value: async () => ({ quota: 2_000_000_000, usage: 1_500_000_000 }),
    })
    Object.defineProperty(navigator, 'gpu', {
      value: { requestAdapter: async () => ({ info: { isFallbackAdapter: false } }) },
    })
  })
  const button = (name) => page.getByRole('button', { name, exact: true })
  const link = (name) => page.getByRole('link', { name, exact: true })
  const field = (name) => page.getByRole('textbox', { name, exact: true })
  const heading = (name) => page.getByRole('heading', { name, exact: true })
  const pause = async () => page.waitForTimeout(150)
  const fit = async (label) => {
    const size = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth])
    assert(size[0] <= size[1], label + ': ' + size.join(' > '))
  }
  const snap = async (name) => {
    await pause()
    await page.screenshot({ path: output + '/' + name + '.png', fullPage: true })
  }
  await page.goto(base + '/playground/')
  await heading('Pine Lake').waitFor()
  await page.locator('.hero').evaluate((i) => i.decode())
  await snap('playground')
  const draft = 'A hand-painted blue ceramic bowl in the evening light'
  await field('Prompt').fill(draft)
  await button('Copy suggested prompt').click()
  const fallback = field('Suggested prompt')
  assert(await fallback.evaluate((t) => t.selectionStart === 0 && t.selectionEnd === t.value.length))
  await page.keyboard.press('Escape')
  assert(await button('Copy suggested prompt').evaluate((el) => document.activeElement === el))
  await button('Select Pine Lake').click()
  await button('Next image').click()
  assert.notEqual(await field('Prompt').inputValue(), draft)
  await button('Previous image').click()
  assert.equal(await field('Prompt').inputValue(), draft)
  await button('Expand image').click()
  await page.keyboard.press('Escape')
  await page.locator('summary').click()
  await button('Remove cached model').click()
  await button('Cancel').click()
  await page.locator('summary').click()
  await field('Seed').fill('4294967296')
  await button('Generate image').click()
  await page.getByRole('alert').waitFor()
  await button('Randomize seed').click()
  await button('Generate image').click()
  await heading('Run on this device?').waitFor()
  await page.getByText(/500 MB of browser storage remains/).waitFor()
  await button('Cancel').click()
  assert(await button('Generate image').evaluate((el) => document.activeElement === el))
  await button('About this beta').click()
  const notice = await page.request.get(base + '/notices.txt')
  assert.match(await notice.text(), /Bonsai Image by Prism ML/)
  await page.keyboard.press('Escape')
  const download = page.waitForEvent('download')
  await button('Download PNG').click()
  const image = await download
  const bytes = await fs.readFile(await image.path())
  assert.equal(bytes.toString('ascii', 1, 4), 'PNG')
  assert.deepEqual([bytes.readUInt32BE(16), bytes.readUInt32BE(20)], [2592, 1728])
  await image.delete()
  console.log(
    'Passed download, draft retention, keyboard focus, manual copy, model and seed validation, consent cancellation.',
  )
  for (const width of [1440, 1024, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 850 })
    await fit('Playground')
    if (width === 390) await snap('mobile')
    await link('Examples').click()
    await fit('Examples')
    assert.equal(await page.locator('.gallery-item').count(), 8)
    if (width === 1440) await snap('examples')
    await link('Install MoDiff').click()
    await fit('Install')
    assert((await link('Installation guide').getAttribute('href')).includes('fix-ui-ux-issues'))
    await link('Playground').first().click()
    if (width === 390) {
      for (let n = 0; n < 6; n++) await button('Next image').click()
      await pause()
      const thumb = await page.locator('.strip button[aria-pressed=true]').boundingBox()
      assert(thumb.x > 0 && thumb.x + thumb.width < width)
      await button('Select Pine Lake').click()
    }
  }
  assert.equal(await field('Prompt').inputValue(), draft)
  console.log('Passed layout and navigation checks at 320, 390, 768, 1024 and 1440 px.')
  await page.setViewportSize({ width: 1500, height: 980 })
  await link('Studio').click()
  const frame = page.frameLocator('iframe')
  const t2i = frame.getByRole('button', { name: /^Text to image/ })
  await t2i.waitFor()
  await page.locator('.loading').waitFor({ state: 'hidden' })
  await snap('launcher')
  await t2i.click()
  const positive = frame.locator('.react-flow__node').getByRole('textbox', { name: 'Prompt *', exact: true })
  await positive.waitFor()
  await frame.getByText('Preparing workflow', { exact: true }).waitFor({ state: 'hidden' })
  await positive.click()
  const scene = 'An orange teapot on a windowsill'
  await positive.fill(scene)
  await positive.blur()
  await button('Generate').click()
  await button('Use Studio prompt').click()
  await heading('Use this Studio prompt?').waitFor()
  assert.equal(await page.locator('.quote').textContent(), scene)
  await button('Use prompt').click()
  assert.equal(await field('Prompt').inputValue(), scene)
  await snap('studio-side')
  await button('Close generator').click()
  await snap('text-to-image')
  await link('Playground').click()
  await button('Use in Studio').click()
  const input = frame
    .locator('.react-flow__node')
    .filter({ hasText: 'Media Input' })
    .locator('img[src^="blob:"]')
    .first()
  await input.waitFor()
  assert.deepEqual(
    await input.evaluate(async (el) => {
      await el.decode()
      return [el.naturalWidth, el.naturalHeight]
    }),
    [2592, 1728],
  )
  await page.waitForTimeout(950)
  await frame.getByRole('button', { name: 'Node error details' }).waitFor({ state: 'hidden' })
  const boxes = await frame
    .locator('.react-flow__node')
    .evaluateAll((nodes) => nodes.map((n) => n.getBoundingClientRect().toJSON()).sort((a, b) => a.left - b.left))
  assert.equal(boxes.length, 3)
  assert(
    boxes[0].right < boxes[1].left && boxes[1].right < boxes[2].left,
    'The new PNG must leave both wires visible',
  )
  await snap('studio-example')
  await page.setViewportSize({ width: 390, height: 850 })
  await button('Generate').focus()
  await page.keyboard.press('Enter')
  await pause()
  assert(await button('Close generator').evaluate((el) => document.activeElement === el))
  assert(await page.locator('iframe').evaluate((el) => el.inert))
  await page.keyboard.press('Escape')
  assert(await button('Generate').evaluate((el) => document.activeElement === el))
  const firstSource = await input.getAttribute('src')
  await link('Playground').click()
  await button('Use in Studio').click()
  await button('New workflow').click()
  await frame
    .locator('.react-flow__node img[src^="blob:"]:not([src="' + firstSource + '"])')
    .first()
    .waitFor()
  await page.getByText(/Image added to a new workflow/).waitFor()
  assert.equal(await frame.getByRole('tab', { name: /Load Image .* Resize .* Preview Image/ }).count(), 2)
  await snap('studio-mobile')
  console.log(
    'Passed Studio task creation, positive prompt import, PNG transfer and narrow drawer keyboard checks.',
  )
  const unsupported = await browser.newPage({ viewport: { width: 390, height: 860 } })
  watch(unsupported)
  await unsupported.addInitScript(() => Object.defineProperty(navigator, 'gpu', { value: undefined }))
  await unsupported.goto(base + '/playground/')
  await unsupported.getByRole('button', { name: 'Check WebGPU again' }).waitFor()
  assert.equal(await unsupported.getByRole('button', { name: 'Generate image' }).count(), 0)
  await unsupported.getByRole('button', { name: 'Next image' }).click()
  await unsupported.getByRole('heading', { name: 'Kolkata at dusk' }).waitFor()
  await unsupported.screenshot({ path: output + '/unsupported.png', fullPage: true })
  for (const route of [
    '/',
    '/playground/',
    '/app/',
    '/get-started/',
    '/examples/',
    '/library/',
    '/models/',
    '/studio/index.html',
    '/gallery/credits.txt',
    '/studio/posters/credits.txt',
  ]) {
    const r = await page.request.get(base + route)
    assert(r.ok(), route)
    assert(r.headers()['content-security-policy'])
  }
  assert.deepEqual(requests, [])
  assert.deepEqual(errors, [])
  console.log(
    'No external requests, model workers, page errors or console errors. Unsupported browser can still explore.',
  )
} finally {
  await browser?.close()
  server.httpServer.close()
}
