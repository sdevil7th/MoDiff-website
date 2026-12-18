// Real on-device tools in the built website. Use the same dedicated 4823
// profile as tools-live.mjs. Run the tests one at a time on each machine.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import { chromium } from 'playwright'
import { hosted, privateBrowser, protect, blockedInline } from './private-origin.mjs'
import { preview } from 'vite'
import { browserOptions, buildId } from './browser-options.mjs'

if (!process.argv.includes('--live')) throw Error('Use --live to approve up to 123 MB of model downloads.')
const root = 'output/vision-live'
await fs.mkdir(root, { recursive: true })
const generated = process.argv.includes('--generated')
const cached = process.argv.includes('--cached')
const sample = generated ? await fs.readFile('output/playwright/live/bonsai-821.png') : null
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
const port = 4823,
  base = hosted || 'http://127.0.0.1:' + port
const evidence = {
  build: buildId(),
  host: process.platform,
  arch: process.arch,
  cached,
  sample: sample ? hash(sample) : 'gallery',
  tasks: {},
  errors: [],
}
const report = () =>
  fs.writeFile(root + (cached ? '/cached.json' : '/record.json'), JSON.stringify(evidence, null, 2))
const server = !hosted && (await preview({ preview: { host: '127.0.0.1', port, strictPort: true } }))
let context, page
try {
  context = await chromium.launchPersistentContext(
    hosted
      ? 'output/private/vision-profile'
      : process.env.MODIFF_TOOLS_TEST_PROFILE || 'output/tools-live/profile',
    {
      ...browserOptions(),
      ...privateBrowser,
      acceptDownloads: true,
      viewport: { width: 1440, height: 990 },
    },
  )
  const finish = await protect(context, cached ? 'vision-cached' : 'vision')
  evidence.browser = context.browser().version()
  const external = []
  if (cached)
    await context.route('https://**/*', (route) =>
      new URL(route.request().url()).origin === base ? route.fallback() : route.abort(),
    )
  context.on('request', (req) => {
    const url = new URL(req.url())
    if (url.origin === base || url.protocol === 'data:' || url.protocol === 'blob:') return
    external.push(url.hostname)
    if (
      cached ||
      req.method() !== 'GET' ||
      url.protocol !== 'https:' ||
      !(url.hostname === 'huggingface.co' || url.hostname.endsWith('.hf.co'))
    )
      evidence.errors.push('Unexpected remote request ' + url.hostname)
  })
  page = await context.newPage()
  page.on('pageerror', (e) => evidence.errors.push(e.message.slice(0, 180)))
  page.on('console', (m) => {
    if (m.type() === 'error' && !blockedInline(m.text()))
      evidence.errors.push(
        m
          .text()
          .replace(/https?:\/\/[^ ]+/g, '[URL]')
          .slice(0, 150),
      )
  })
  const button = (name) => page.getByRole('button', { name, exact: true })
  const shot = (name) => page.screenshot({ path: root + '/' + name + '.png' })
  const prompt = page.getByRole('textbox', { name: 'Prompt', exact: true })
  const modal = page.locator('dialog[open]')
  const review = modal.getByLabel('Review suggestion')
  const open = async (name, buffer) => {
    const [picker] = await Promise.all([page.waitForEvent('filechooser'), button('Open PNG').click()])
    const previous = await page.locator('.hero').getAttribute('src')
    await picker.setFiles({ name, mimeType: 'image/png', buffer })
    await page.waitForFunction((old) => {
      const src = document.querySelector('.hero')?.src
      return src?.startsWith('blob:') && src !== old
    }, previous)
    await page.locator('.hero').evaluate((img) => img.decode())
  }
  const download = async (name) => {
    const [d] = await Promise.all([page.waitForEvent('download'), button(name + ' PNG').click()])
    const path = root + '/' + name.toLowerCase() + '.png'
    await d.saveAs(path)
    const bytes = await fs.readFile(path)
    assert.equal(bytes.toString('ascii', 1, 4), 'PNG')
    const dims = [bytes.readUInt32BE(16), bytes.readUInt32BE(20)]
    assert.deepEqual(
      dims,
      await modal.locator('.map-result').evaluate(async (img) => {
        await img.decode()
        return [img.naturalWidth, img.naturalHeight]
      }),
    )
    assert(dims.every((n) => n > 0 && n <= 1024))
    if (generated) assert.deepEqual(dims, [1024, 1024])
    return { sha256: hash(bytes), dims }
  }
  const startTool = async (name) => {
    const count = external.length
    const before = await prompt.inputValue()
    const start = Date.now()
    await button(name).click()
    await button('Run on device').waitFor()
    assert.equal(external.length, count, 'No model fetch before consent')
    await button('Run on device').click()
    await modal
      .locator('.map-result,textarea[aria-label="Review suggestion"],[role=alert]')
      .first()
      .waitFor({ timeout: 480000 })
    const elapsed = Date.now() - start
    if (await modal.locator('[role=alert]').count())
      throw Error(await modal.locator('[role=alert]').first().innerText())
    assert.equal(await prompt.inputValue(), before)
    evidence.tasks[name] = { elapsed }
    return evidence.tasks[name]
  }
  await page.goto(base + '/playground/')
  await button('Open PNG').waitFor()
  if (sample) await open('sailboat.png', sample)
  await prompt.fill('Keep this prompt until I apply the result')
  await prompt.blur()
  assert.equal(external.length, 0)
  const detection = await startTool('Detect objects')
  detection.overlay = await download('Boxes')
  detection.text = (await review.count()) ? await review.inputValue() : ''
  if (generated) assert.match(detection.text, /\bboat\b/i)
  await shot('detection')
  if (detection.text) {
    await button('Apply to prompt').click()
    assert.equal(await prompt.inputValue(), detection.text)
  } else await button('Close').click()
  await report()
  const foreground = await startTool('Remove background')
  foreground.cutout = await download('Cutout')
  await shot('background')
  await button('Mask').click()
  foreground.mask = await download('Mask')
  assert.notEqual(foreground.mask.sha256, foreground.cutout.sha256)
  await shot('foreground')
  await button('Cutout').click()
  await button('Use image').click()
  await page.getByRole('heading', { name: 'Cutout', exact: true }).waitFor()
  const [copy] = await Promise.all([page.waitForEvent('download'), button('Download PNG').click()])
  assert.equal(hash(await fs.readFile(await copy.path())), foreground.cutout.sha256)
  await report()
  const fixture = 'output/v03/vision/text.png'
  const handwriting = await fs.readFile(fixture).catch(async (e) => {
    if (e.code !== 'ENOENT') throw e
    const encoded = await page.evaluate(() => {
      const canvas = Object.assign(document.createElement('canvas'), { width: 520, height: 110 })
      const ctx = canvas.getContext('2d')
      ctx.fillStyle = 'white'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      ctx.font = '64px cursive'
      ctx.fillStyle = 'black'
      ctx.fillText('A blue lake', 24, 78, 470)
      return canvas.toDataURL().split(',')[1]
    })
    const bytes = Buffer.from(encoded, 'base64')
    await fs.mkdir('output/v03/vision', { recursive: true })
    await fs.writeFile(fixture, bytes, { flag: 'wx' })
    return bytes
  })
  evidence.textSample = hash(handwriting)
  await open('line.png', handwriting)
  const ocr = await startTool('Read text')
  ocr.text = await review.inputValue()
  assert(ocr.text.trim())
  if (evidence.textSample === '91a7752ea5f6086fa5ca4555dcc84e54d2f37f5cda2be64a8888511378c297b3') {
    // Record quality separately from whether a user can review and correct a result.
    ocr.exact = ocr.text === 'A blue lake'
    await report()
    if (process.argv.includes('--strict-ocr')) assert.equal(ocr.text, 'A blue lake')
    assert.equal(ocr.text.replace(/\s/g, '').replace(/\.$/, ''), 'Abluelake')
  }
  if (hosted) assert.equal(evidence.textSample, '91a7752ea5f6086fa5ca4555dcc84e54d2f37f5cda2be64a8888511378c297b3')
  await shot('ocr')
  await review.fill('Reviewed A blue lake')
  await button('Apply to prompt').click()
  assert.equal(await prompt.inputValue(), 'Reviewed A blue lake')
  await page.getByRole('link', { name: 'Models', exact: true }).click()
  for (const title of ['Detect objects', 'Remove background', 'Read text']) {
    const card = page
      .locator('.model-card')
      .filter({ has: page.getByRole('heading', { name: title, exact: true }) })
    await card.getByText('Cached on device', { exact: true }).waitFor()
  }
  evidence.hosts = [...new Set(external)]
  assert.deepEqual(evidence.errors, [])
  await report()
  await finish?.()
  console.log('Verified all vision tools', evidence)
} catch (error) {
  await page?.screenshot({ path: root + '/failure.png' }).catch(() => {})
  evidence.failure = error.message.replace(/https?:\/\/[^ ]+/g, '[URL]').slice(0, 300)
  await report()
  throw error
} finally {
  await context?.close()
  if (server) await server.close()
}
