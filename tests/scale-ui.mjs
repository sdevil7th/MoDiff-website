import { chromium } from 'playwright'
import { hosted, protect } from './private-origin.mjs'
import { preview } from 'vite'
import { browserOptions, buildId } from './browser-options.mjs'
import fs from 'node:fs/promises'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'

if (!process.argv.includes('--live')) throw Error('Use --live for an opt-in 4.4 GB test.')
const port = 4806
const root = 'output/upscale'
await fs.access(root + '/input.png')
const app = !hosted && (await preview({ preview: { host: '127.0.0.1', port, strictPort: true } }))
const base = hosted || 'http://127.0.0.1:' + port
const report = { build: buildId(), platform: process.platform, errors: [] }
let ctx, page
try {
  ctx = await chromium.launchPersistentContext(
    hosted ? '' : process.env.MODIFF_UPSCALE_TEST_PROFILE || root + '/chrome',
    {
      ...browserOptions(),
      acceptDownloads: true,
      viewport: { width: 1440, height: 1060 },
    },
  )
  const finish = await protect(ctx, 'upscale')
  report.browser = ctx.browser().version()
  page = await ctx.newPage()
  const hosts = new Set()
  if (hosted) {
    ctx.on('requestfailed', (req) => {
      const url = new URL(req.url())
      if (url.protocol === 'https:') console.log('Failed download', url.hostname, req.failure()?.errorText)
    })
    ctx.on('response', (res) => {
      if (res.status() >= 400) console.log('Download error', new URL(res.url()).hostname, res.status())
    })
  }
  ctx.on('request', (req) => {
    const u = new URL(req.url())
    if (u.origin === base || u.protocol === 'data:') return
    hosts.add(u.hostname)
    if (
      u.protocol !== 'https:' ||
      !(u.hostname === 'huggingface.co' || u.hostname.endsWith('.hf.co')) ||
      !['GET', 'HEAD', 'OPTIONS'].includes(req.method())
    )
      report.errors.push('Unexpected request ' + u.hostname)
  })
  page.on('pageerror', (e) => report.errors.push(e.message.slice(0, 150)))
  const button = (name) => page.getByRole('button', { name, exact: true })
  await page.goto(base + '/playground/')
  const [picker] = await Promise.all([page.waitForEvent('filechooser'), button('Open PNG').click()])
  await picker.setFiles(root + '/input.png')
  await page.getByRole('heading', { name: 'Imported image', exact: true }).waitFor()
  await button('Upscale image 2×').click()
  await button('Upscale 2×').waitFor()
  assert.equal(hosts.size, 0)
  report.input = await page.locator('.hero').evaluate(async (el) => {
    await el.decode()
    return [el.naturalWidth, el.naturalHeight]
  })
  assert.deepEqual(report.input, [256, 256])
  console.log('Starting 2× upscale', report.build)
  const t = Date.now()
  await button('Upscale 2×').click()
  await page.waitForFunction(
    () =>
      document.querySelector('.error') ||
      document.querySelector('.canvas-bar h1')?.textContent.includes('Upscaled 2×'),
    null,
    { timeout: 1800000 },
  )
  report.elapsedMs = Date.now() - t
  if (await page.locator('.error').count()) throw Error(await page.locator('.error').first().innerText())
  report.output = await page.locator('.hero').evaluate(async (el) => {
    await el.decode()
    return [el.naturalWidth, el.naturalHeight]
  })
  assert.deepEqual(report.output, [512, 512])
  const [download] = await Promise.all([page.waitForEvent('download'), button('Download PNG').click()])
  await download.saveAs(root + '/result-ui.png')
  const png = await fs.readFile(root + '/result-ui.png')
  assert.equal(png.subarray(1, 4).toString(), 'PNG')
  report.sha256 = createHash('sha256').update(png).digest('hex')
  report.hosts = [...hosts]
  assert.deepEqual(report.errors, [])
  await page.screenshot({ path: root + '/ui.png', fullPage: true })
  console.log(report)
  await finish?.()
  await fs.writeFile(root + '/report.json', JSON.stringify(report, null, 2))
} catch (e) {
  if (page) await page.screenshot({ path: root + '/error.png' })
  throw e
} finally {
  await ctx?.close()
  if (app) await app.close()
}
