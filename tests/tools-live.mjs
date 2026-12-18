// Run only with explicit --live. The local sample is a previously generated PNG
// and an optional short synthetic recording, never personal media.
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import { chromium } from 'playwright'
import { hosted, privateBrowser, protect } from './private-origin.mjs'
import { preview } from 'vite'
import { browserOptions, buildId } from './browser-options.mjs'
if (!process.argv.includes('--live')) throw new Error('Pass --live for model downloads.')
const root = 'output/tools-live'
await fs.mkdir(root, { recursive: true })
const evidence = { build: buildId(), host: process.platform, arch: process.arch, tasks: {}, errors: [] }
const port = 4823
const base = hosted || 'http://127.0.0.1:' + port
const app = !hosted && (await preview({ preview: { port, host: '127.0.0.1', strictPort: true } }))
let ctx
try {
  ctx = await chromium.launchPersistentContext(
    hosted ? '' : process.env.MODIFF_TOOLS_TEST_PROFILE || root + '/profile',
    {
      ...browserOptions(),
      ...privateBrowser,
      acceptDownloads: true,
      viewport: { width: 1440, height: 1000 },
    },
  )
  const finish = await protect(ctx, 'tools')
  evidence.browser = ctx.browser().version()
  const page = await ctx.newPage()
  const external = new Set()
  ctx.on('request', (req) => {
    const u = new URL(req.url())
    if (u.origin === base || u.protocol === 'data:' || u.protocol === 'blob:') return
    if (
      u.protocol !== 'https:' ||
      !(u.hostname === 'huggingface.co' || u.hostname.endsWith('.hf.co')) ||
      !['GET', 'HEAD', 'OPTIONS'].includes(req.method())
    )
      evidence.errors.push('Unexpected request ' + u.hostname)
    external.add(u.hostname)
  })
  page.on('pageerror', (e) => evidence.errors.push(e.message.slice(0, 140)))
  page.on('console', (m) => {
    if (m.type() === 'error')
      console.log(
        'Console',
        m
          .text()
          .replace(/https?:[^ ]+/g, '[redacted]')
          .slice(0, 160),
      )
  })
  const button = (name) => page.getByRole('button', { name, exact: true })
  const prompt = page.getByRole('textbox', { name: 'Prompt', exact: true })
  const sample = process.argv.includes('--generated')
  page.setDefaultTimeout(30000)
  await page.goto(base + '/playground/')
  await button('Open PNG').waitFor()
  if (sample) {
    const [selection] = await Promise.all([page.waitForEvent('filechooser'), button('Open PNG').click()])
    await selection.setFiles('output/playwright/live/bonsai-821.png')
    await page.waitForFunction(() => document.querySelector('.hero')?.src.startsWith('blob:'))
  }
  await prompt.fill('A red sailboat on a calm mountain lake')
  await prompt.blur()
  const cdp = await ctx.browser().newBrowserCDPSession()
  const { gpu } = await cdp.send('SystemInfo.getInfo')
  evidence.gpu = gpu.devices.map((d) => d.deviceString)
  evidence.adapter = await page.evaluate(async () => {
    const gpu = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' })
    return gpu
      ? [gpu.info.vendor, gpu.info.architecture, gpu.info.isFallbackAdapter, gpu.features.has('shader-f16')]
      : null
  })
  console.log('Testing', evidence.build, evidence.browser, evidence.gpu, evidence.adapter)
  assert.equal(external.size, 0)
  const jobs = ['Predict depth', 'Describe image', 'Improve prompt']
  if (process.argv.includes('--speech')) jobs.push('Transcribe audio')
  for (const task of jobs) {
    const start = Date.now()
    try {
      await button(task).click()
      if (task === 'Transcribe audio') await page.getByLabel('Audio clip').setInputFiles('output/assist/voice.wav')
      const before = await prompt.inputValue()
      await button('Run on device').click()
      const modal = page.locator('dialog[open]')
      await modal
        .locator('.map-result,textarea[aria-label="Review suggestion"],[role=alert]')
        .first()
        .waitFor({ timeout: 480000 })
      if (await modal.locator('[role=alert]').count())
        throw Error(await modal.locator('[role=alert]').first().innerText())
      const item = { elapsed: Date.now() - start }
      if (task === 'Predict depth') {
        const img = modal.locator('.map-result')
        item.dimensions = await img.evaluate(async (img) => {
          await img.decode()
          return [img.naturalWidth, img.naturalHeight]
        })
        assert(item.dimensions.every((v) => v > 0 && v <= 1024))
        const [d] = await Promise.all([page.waitForEvent('download'), button('Depth PNG').click()])
        await d.saveAs(root + '/depth.png')
        assert((await fs.stat(root + '/depth.png')).size > 512)
      } else {
        const review = page.getByLabel('Review suggestion')
        item.text = await review.inputValue()
        assert(item.text.trim().length > 0)
      }
      assert.equal(await prompt.inputValue(), before)
      await page.screenshot({ path: root + '/' + task.replaceAll(' ', '-') + '.png' })
      if (task === 'Transcribe audio' || task === 'Predict depth') await button('Close').click()
      else {
        await button('Apply to prompt').click()
        assert.equal(await prompt.inputValue(), item.text)
      }
      evidence.tasks[task] = item
      console.log(task, item)
    } catch (e) {
      evidence.errors.push(task + ' ' + String(e.message).slice(0, 205))
      console.log(evidence.errors.at(-1))
      await page.screenshot({ path: root + '/failed-' + task + '.png' })
      await page.keyboard.press('Escape')
    }
    await fs.writeFile(root + '/record.json', JSON.stringify(evidence, null, 2))
  }
  evidence.external = [...external]
  await page.getByRole('link', { name: 'Models', exact: true }).click()
  await page
    .getByText('Cached on device', { exact: true })
    .nth(jobs.length - 1)
    .waitFor()
  await fs.writeFile(root + '/record.json', JSON.stringify(evidence, null, 2))
  assert.deepEqual(evidence.errors, [])
  await finish?.()
} finally {
  await ctx?.close()
  if (app) await app.close()
}
