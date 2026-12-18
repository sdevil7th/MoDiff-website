// Signed-out Chrome smoke test on the real sites, including the Hub's wrapper.
// Add --live for a ~27 MB depth model and a second run with cached weights.
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { chromium } from 'playwright'
import pkg from '../package.json' with { type: 'json' }
import { browserOptions } from './browser-options.mjs'

const [target, mode, ...rest] = process.argv.slice(2)
const space = 'https://sourav-das-modiff.static.hf.space'
const origins = {
  'local-netlify': 'http://127.0.0.1:4962',
  'local-space': 'http://127.0.0.1:4963',
  netlify: 'https://modiff.sourav-das.in',
  space,
  hub: 'https://huggingface.co/spaces/sourav-das/MoDiff',
}
assert(Object.hasOwn(origins, target) && !rest.length && (!mode || mode === '--live'))
const url = origins[target]
const origin = target === 'hub' ? space : url
const output = 'output/playwright/public-' + target
await mkdir(output, { recursive: true })
const browser = await chromium.launch(browserOptions())
const report = { target, origin, platform: process.platform, chrome: browser.version(), runs: [], errors: [] }
let page
try {
  const ctx = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 1600, height: 1050 } })
  page = await ctx.newPage()
  page.setDefaultTimeout(75000)
  let consent = false
  let parts = [], weights = 0, manifests = 0
  const checks = []
  ctx.on('request', (request) => {
    const u = new URL(request.url())
    // The Hub wrapper can resolve its own Space files, independently of Studio.
    const model = u.hostname === 'huggingface.co' && u.pathname.includes('/resolve/') && !u.pathname.startsWith('/spaces/')
    if (u.origin !== origin && !model && !u.hostname.endsWith('.hf.co')) return
    checks.push(request.allHeaders().then((headers) => {
      if (headers.authorization) report.errors.push('Unexpected authorization header')
    }, () => report.errors.push('Could not inspect request headers')))
    if (model && !consent) report.errors.push('Model request before consent')
    if (model && request.method() === 'GET' && u.pathname.endsWith('.onnx')) weights++
    if (u.origin === origin && u.pathname.includes('.wasm.part/')) {
      if (u.pathname.endsWith('/manifest.json')) manifests++
      else parts.push(Number(u.pathname.split('/').at(-1)))
    }
  })
  ctx.on('response', (response) => {
    if (new URL(response.url()).origin === origin &&
        (response.status() === 401 || response.headers()['www-authenticate']))
      report.errors.push('Unexpected hosting challenge')
  })
  const button = (root, name) => root.getByRole('button', { name, exact: true }).first()
  const open = async () => {
    const site = await page.goto(url, { waitUntil: 'domcontentloaded' })
    assert.equal(site?.status(), 200)
    assert.equal(new URL(page.url()).origin, new URL(url).origin)
    const isSpace = (frame) => frame.parentFrame() === page.mainFrame() && URL.parse(frame.url())?.origin === space
    const app = target === 'hub'
      ? page.frames().find(isSpace) ?? await page.waitForEvent('framenavigated', isSpace)
      : page
    const editor = app.frameLocator('iframe[title="MoDiff workflow editor"]')
    await editor.getByTestId('workflow-task-text_to_image').waitFor()
    assert.equal(await app.locator('meta[name="modiff-version"]').getAttribute('content'), pkg.version)
    assert.equal(await app.locator('meta[name="modiff-edition"]').getAttribute('content'), 'invite')
    assert.equal(await app.locator('input[type="password"]').count(), 0)
    await editor.getByText('Runs in browser', { exact: true }).click()
    const tasks = await editor.locator('[data-testid^="workflow-task-"]')
      .evaluateAll((els) => els.map((el) => el.dataset.testid.slice('workflow-task-'.length)).sort())
    assert.deepEqual(tasks, ['depth_estimation', 'image_to_text', 'text_to_audio', 'text_to_image', 'text_to_video'])
    report.tasks = tasks
    await page.screenshot({ path: output + '/studio.png', animations: 'disabled' })
    return { app, editor }
  }
  const { app, editor } = await open()
  if (mode === '--live') {
    await editor.getByTestId('workflow-task-depth_estimation').click()
    const nodes = editor.locator('.react-flow__node')
    await button(nodes, 'Choose model').click()
    const picker = editor.getByRole('dialog', { name: 'Choose model' })
    await button(picker, 'Browser compatible').click()
    await picker.getByTestId('browser-model').getByRole('button').first().click()
    await nodes.getByLabel('Source PNG', { exact: true }).setInputFiles('output/upscale/input.png')
    await nodes.locator('img[alt="Source PNG"]').waitFor()
    for (const cached of [false, true]) {
      await editor.getByTestId('studio-run').click()
      const review = app.getByRole('dialog', { name: 'Run in browser' })
      const go = button(review, 'Run on device')
      await go.waitFor()
      assert((await review.innerText()).includes(cached ? 'Downloaded in this browser' : 'First download'))
      consent = true
      const start = Date.now()
      await go.click()
      const result = review.locator('img[alt="Browser result"]')
      await result.or(review.getByRole('alert')).first().waitFor({ timeout: 300000 })
      assert(await result.isVisible(), 'No depth preview')
      const pixels = await result.evaluate(async (img) => {
        await img.decode()
        const canvas = document.createElement('canvas')
        canvas.width = img.naturalWidth
        canvas.height = img.naturalHeight
        const ctx = canvas.getContext('2d')
        ctx.drawImage(img, 0, 0)
        const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height)
        const shades = new Set()
        for (let i = 0; i < data.length; i += 4) shades.add(data[i])
        const sha = await crypto.subtle.digest('SHA-256', data)
        return { width: canvas.width, height: canvas.height, shades: shades.size,
          hash: Array.from(new Uint8Array(sha), (v) => v.toString(16).padStart(2, '0')).join('') }
      })
      assert(pixels.width === 256 && pixels.height === 256 && pixels.shades > 8)
      assert(cached ? weights === 0 : weights > 0)
      assert.equal(manifests, cached ? 0 : 1)
      assert.deepEqual(parts.toSorted((a, b) => a - b), Array.from({ length: cached ? 0 : 15 }, (_, i) => i))
      report.runs.push({ cached, weights, manifests, parts, pixels, ms: Date.now() - start })
      await button(review, 'Done').click()
      await nodes.locator('img[alt="Browser result"]').waitFor()
      await page.screenshot({ path: output + (cached ? '/cached.png' : '/cold.png'), animations: 'disabled' })
      parts = []
      weights = manifests = 0
      consent = false
    }
    assert.deepEqual(report.runs[0].pixels, report.runs[1].pixels)
  }
  await Promise.all(checks)
  assert.deepEqual(report.errors, [])
  await writeFile(output + '/record.json', JSON.stringify(report, null, 2))
  console.log(JSON.stringify(report))
} catch (error) {
  await page?.screenshot({ path: output + '/failure.png' }).catch(() => {})
  throw error
} finally {
  await browser.close()
}
