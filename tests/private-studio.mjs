// Run against the authenticated site using only synthetic content and an empty browser context.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { chromium } from 'playwright'
import pkg from '../package.json' with { type: 'json' }
import { browserOptions } from './browser-options.mjs'
import { hosted, protect } from './private-origin.mjs'

const out = 'output/playwright/private-studio'
await mkdir(out, { recursive: true })
assert.equal(new URL(hosted).protocol, 'https:')
const browser = await chromium.launch(browserOptions())
try {
  const context = await browser.newContext({
    viewport: { width: 1536, height: 960 },
    serviceWorkers: 'block',
    acceptDownloads: true,
  })
  const finish = await protect(context, 'studio')
  const violations = []
  const catalogs = new Set()
  // Keep this check independent of the model test runs. Do not forward any external requests.
  await context.route('**/*', (route) => {
    const req = route.request()
    const url = new URL(req.url())
    if (['data:', 'blob:'].includes(url.protocol)) return route.fallback()
    if (url.origin !== hosted || req.method() !== 'GET' || /\.worker-|\.wasm$/.test(url.pathname)) {
      violations.push('Unexpected request before consent')
      return route.abort()
    }
    return route.fallback()
  })
  context.on('response', (response) => {
    const url = new URL(response.url())
    if (url.origin === hosted && response.ok() && /^\/studio\/\w+\.bin$/.test(url.pathname)) {
      catalogs.add(url.pathname)
    }
  })
  const page = await context.newPage()
  page.setDefaultTimeout(45000)
  page.on('pageerror', () => violations.push('Uncaught page error'))
  page.on('websocket', () => violations.push('Unexpected WebSocket'))
  page.on('worker', () => violations.push('Unexpected worker'))
  const button = (name) => page.getByRole('button', { name, exact: true })
  const frame = page.frameLocator('iframe')
  const editor = (name) => frame.getByRole('button', { name, exact: true })
  const start = page.getByRole('dialog', { name: 'Quick start' })
  const prompt = frame.locator('.react-flow__node').getByRole('textbox', { name: 'Prompt *', exact: true })
  const draft = 'A lighthouse above a quiet bay on a snowy evening'
  const settled = async () => {
    await prompt.waitFor()
    await frame.getByText('Preparing workflow', { exact: true }).waitFor({ state: 'hidden' })
    const location = new URL(await frame.locator('body').evaluate(() => window.location.href))
    assert.equal(location.origin, hosted)
    assert.match(location.pathname, /^\/studio\/(?:index\.html)?$/)
    assert.equal(await frame.locator('.react-flow__node').count(), 4)
    assert(await frame.getByTestId('studio-run').isDisabled())
  }
  const response = await page.goto(hosted + '/')
  assert(response?.ok())
  assert.equal(new URL(page.url()).origin, hosted)
  assert.equal(await page.locator('meta[name="modiff-version"]').getAttribute('content'), pkg.version)
  const template = frame.getByRole('button', { name: /^Text to image/ })
  await template.waitFor()
  await button('Quick start').click()
  await start.getByRole('link', { name: /^Build a workflow/ }).click()
  await template.click()
  await settled()
  await prompt.click()
  await prompt.fill(draft)
  await prompt.blur()
  await frame.getByRole('button', { name: 'Use prompt in browser' }).waitFor()
  await frame.getByRole('button', { name: /Save Text to image/ }).click()
  const library = editor('Workflow library')
  const mine = editor('My workflows')
  if (!(await mine.isVisible())) await library.click()
  await mine.click()
  await editor('Text to image').waitFor()
  await library.click()
  await page.reload()
  await settled()
  assert.equal(await prompt.inputValue(), draft)
  assert(catalogs.has('/studio/nodes.bin'), 'Missing Studio registry')
  await frame.getByText('Loading stage controls…', { exact: true }).first().waitFor({ state: 'hidden' })
  const fit = editor('Fit workflow in view')
  await fit.click()
  await page.mouse.move(1, 1)
  await fit.and(frame.locator('[aria-busy="true"]')).waitFor({ state: 'hidden' })
  await page.screenshot({ path: out + '/studio.png', animations: 'disabled' })

  await button('Quick start').click()
  await start.getByRole('button', { name: /^Export a Studio draft/ }).click()
  const include = page.getByRole('checkbox', { name: /Include workflow details/ })
  assert.equal(await include.isChecked(), false)
  assert(await button('PNG with draft').isDisabled())
  await include.check()
  assert(await button('PNG with draft').isEnabled())
  await page.keyboard.press('Escape')
  await button('Export draft').click()
  assert.equal(await include.isChecked(), false)
  assert(await button('PNG with draft').isDisabled())
  const [file] = await Promise.all([page.waitForEvent('download'), button('Download workflow').click()])
  assert.equal(file.suggestedFilename(), 'modiff-workflow-package.json')
  const bytes = await readFile(await file.path())
  await file.delete()
  const workflow = JSON.parse(bytes)
  assert.equal(workflow.manifest.packageType, 'modiff-workflow-share')
  assert.equal(workflow.apiGraph, null)
  assert.equal(workflow.latestOutput, null)
  assert.equal(workflow.graph.nodes.length, 4)
  assert(
    workflow.graph.nodes.some((node) =>
      Object.entries(node.data.blockInstanceV2?.values ?? {}).some(
        ([key, value]) => key.endsWith(':prompt') && value === draft,
      ),
    ),
    'The saved positive prompt was missing from the exported graph',
  )

  await button('About this beta').click()
  await button('Beta feedback').click()
  const feedback = page.getByRole('dialog', { name: 'Beta feedback' })
  const note = 'I reopened the saved Studio draft.'
  await feedback.getByRole('textbox', { name: 'Actual result' }).fill(note)
  await button('Review draft').click()
  const report = await feedback.getByRole('textbox', { name: 'Feedback draft' }).inputValue()
  assert(report.includes(pkg.version) && report.includes(note) && !report.includes(draft))
  await page.keyboard.press('Escape')
  await button('Quick start').click()
  await start.getByRole('button', { name: /^Try a depth map/ }).click()
  await button('Run on device').waitFor()
  await page.keyboard.press('Escape')
  assert.equal(await prompt.inputValue(), draft)
  assert.deepEqual(violations, [])
  const result = {
    version: pkg.version,
    browser: browser.version(),
    platform: process.platform,
    catalogs: [...catalogs].sort(),
    workflowSha256: createHash('sha256').update(bytes).digest('hex'),
    savedPromptRestored: true,
    pngOptInReset: true,
    feedbackReviewed: true,
    modelRequests: 0,
  }
  await finish()
  await writeFile(out + '/record.json', JSON.stringify(result, null, 2))
  console.log('Private Studio passed', result)
} finally {
  await browser.close()
}
