import { browserOptions, buildId } from './browser-options.mjs'
import { hosted, protect } from './private-origin.mjs'
/** Opt in to a real model download and browser GPU run. Uses only an isolated test profile. */
import { chromium } from 'playwright'
import { preview } from 'vite'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import assert from 'node:assert/strict'
if (!process.argv.includes('--live')) throw Error('Use --live to authorize a download of approximately 3.9 GB.')
const base = hosted || 'http://127.0.0.1:4751'
const fromStudio = process.argv.includes('--studio')
const allSizes = process.argv.includes('--sizes')
if (allSizes && !fromStudio) throw Error('Use --studio with --sizes to exercise the full handoff.')
const firstSize = allSizes ? 512 : 1024
const output = fromStudio ? 'output/playwright/studio-live' : 'output/playwright/live'
await fs.mkdir(output, { recursive: true })
const app = !hosted && (await preview({ preview: { host: '127.0.0.1', port: 4751, strictPort: true } }))
const messages = [],
  domains = new Set()
let ctx, page
try {
  ctx = await chromium.launchPersistentContext(hosted ? '' : join(tmpdir(), 'modiff-webgpu-test-20261216-v1'), {
    ...browserOptions(),
    headless: true,
    acceptDownloads: true,
    viewport: { width: 1600, height: 1040 },
  })
  const finish = await protect(ctx, 'generation')
  page = await ctx.newPage()
  // Record the PNG behind the native preview without enabling blob fetches in Studio.
  await page.addInitScript(() => {
    if (!['/studio/', '/studio/index.html'].includes(location.pathname)) return
    const create = URL.createObjectURL.bind(URL)
    window.testPreviews = new Map()
    URL.createObjectURL = (blob) => {
      const url = create(blob)
      if (blob.type === 'image/png') window.testPreviews.set(url, blob)
      return url
    }
  })
  page.on('pageerror', (e) => messages.push(e.message))
  ctx.on('request', (req) => {
    const url = new URL(req.url())
    if (url.origin === base || url.protocol === 'data:') return
    domains.add(url.hostname)
    if (
      !['GET', 'HEAD', 'OPTIONS'].includes(req.method()) ||
      url.protocol !== 'https:' ||
      !(url.hostname === 'huggingface.co' || url.hostname.endsWith('.hf.co'))
    )
      messages.push('Unexpected host or method ' + url.hostname)
  })
  const button = (name) => page.getByRole('button', { name, exact: true })
  const snap = (name) => page.screenshot({ path: output + '/' + name + '.png', fullPage: true })
  const studio = page.frameLocator('iframe')
  const repeats = []
  if (allSizes) {
    await page.goto(base + '/models/')
    const label = page.locator('.local-checks [role=status] b')
    await button('Check device').click()
    await page.getByText('GPU check passed', { exact: true }).waitFor({ timeout: 20000 })
    assert.equal(await label.textContent(), 'GPU check passed')
    assert.equal(domains.size, 0)
  }
  await page.goto(base + (fromStudio ? '/library/' : '/playground/'))
  const prompt =
    'A photograph of a small red sailboat on a turquoise alpine lake, snow-covered peaks in the distance, sunlight reflecting on the water, wide landscape photograph.'
  const field = page.getByLabel('Prompt', { exact: true })
  if (fromStudio) {
    await page.getByRole('checkbox', { name: 'Auto-save new results' }).check()
    await page.getByRole('link', { name: 'Studio', exact: true }).click()
    await studio.getByRole('button', { name: /^Text to image/ }).click()
    const node = studio.locator('.react-flow__node').getByRole('textbox', { name: 'Prompt *', exact: true })
    await node.waitFor()
    await studio.getByText('Preparing workflow', { exact: true }).waitFor({ state: 'hidden' })
    await node.click()
    await node.fill(prompt)
    await node.blur()
    await button('Generate').click()
    await button('Use Studio prompt').click()
    assert.equal(await page.locator('.quote').textContent(), prompt)
    await button('Use prompt').click()
    assert.equal(await field.inputValue(), prompt)
  } else {
    await field.fill(prompt)
  }
  await page.getByLabel('Seed', { exact: true }).fill('821')
  if (allSizes) await page.getByLabel('Output size').selectOption(String(firstSize))
  await button('Generate image').click()
  await snap('consent')
  assert.equal(domains.size, 0)
  const started = Date.now()
  await button('Load & generate').click()
  console.log('Generation started.')
  await page.waitForFunction(
    () => document.querySelector('.error, .strip-tabs button:nth-child(2), .panel-picture img[src^="blob:"]'),
    null,
    { timeout: 1_200_000 },
  )
  const elapsed = Date.now() - started
  if (await page.locator('.error').count()) throw Error(await page.locator('.error').innerText())
  const preview = page.locator(fromStudio ? '.panel-picture img' : '.hero')
  await preview.evaluate((i) => i.decode())
  const checkImage = async (size) => {
    assert.deepEqual(await preview.evaluate((i) => [i.naturalWidth, i.naturalHeight]), [size, size])
    if (allSizes) await snap('generated-' + size)
  }
  await checkImage(firstSize)
  console.log('First result', firstSize, elapsed)
  if (fromStudio) {
    const runs = allSizes
      ? [
          [512, 822],
          [768, 822],
          [1024, 822],
          [1024, 821],
        ]
      : [
          [1024, 822],
          [1024, 821],
        ]
    for (const [size, seed] of runs) {
      const original = await preview.getAttribute('src')
      if (allSizes) await page.getByLabel('Output size').selectOption(String(size))
      await page.getByLabel('Seed', { exact: true }).fill(String(seed))
      const t = Date.now()
      await button('Generate image').click()
      await page.waitForFunction(
        (old) =>
          document.querySelector('.error') ||
          document.querySelector('.panel-picture img')?.getAttribute('src') !== old,
        original,
        { timeout: 600000 },
      )
      const elapsedMs = Date.now() - t
      if (await page.locator('.error').count()) throw Error(await page.locator('.error').innerText())
      await preview.evaluate((i) => i.decode())
      await checkImage(size)
      repeats.push({ size, seed, elapsedMs })
      console.log('Loaded model', size, seed, elapsedMs)
    }
  }
  await snap('result')
  const waiting = page.waitForEvent('download')
  await button('Download PNG').click()
  const download = await waiting
  await download.saveAs(output + '/bonsai-821.png')
  const bytes = await fs.readFile(output + '/bonsai-821.png')
  const hash = createHash('sha256').update(bytes).digest('hex')
  console.log('Downloaded', bytes.length, 'bytes after', elapsed, 'ms', hash)
  await button('Free GPU').click()
  await button('Generate image').waitFor()
  await button(fromStudio ? 'Send to canvas' : 'Use in Studio').click()
  const image = studio
    .locator('.react-flow__node')
    .filter({ hasText: 'Media Input' })
    .locator('img[src^="blob:"]')
    .first()
  const newDraft = button('New workflow')
  await Promise.race([newDraft.waitFor({ timeout: 30000 }), image.waitFor({ timeout: 30000 })])
  if (await newDraft.isVisible()) await newDraft.click()
  await image.waitFor({ timeout: 30000 })
  const result = await image.evaluate(async (i) => {
    await i.decode()
    const buffer = await window.testPreviews.get(i.src).arrayBuffer()
    const digest = await crypto.subtle.digest('SHA-256', buffer)
    return [
      i.naturalWidth,
      i.naturalHeight,
      buffer.byteLength,
      Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join(''),
    ]
  })
  assert.deepEqual(result, [1024, 1024, bytes.length, hash])
  await page.waitForTimeout(1200)
  const dismiss = studio.getByRole('button', { name: 'Dismiss', exact: true })
  if (await dismiss.count()) await dismiss.first().click()
  const fit = studio.getByRole('button', { name: 'Fit workflow in view', exact: true })
  if (await fit.count()) await fit.click()
  await page.waitForTimeout(500)
  await page.mouse.move(100, 200)
  await snap('handoff')
  if (fromStudio) {
    await page.getByRole('link', { name: 'Library', exact: true }).click()
    await page.reload()
    if (allSizes) {
      for (const size of [512, 768, 1024]) {
        const saved = page.locator('.lib-grid article').filter({ hasText: size + ' × ' + size + ' · Seed 822' })
        await saved.first().waitFor()
        assert.equal(await saved.first().locator('p').textContent(), prompt)
      }
    }
    for (const seed of [821, 822]) {
      const saved = page
        .locator('.lib-grid article')
        .filter({ hasText: 'Seed ' + seed })
        .first()
      await saved.waitFor()
      assert.equal(await saved.locator('p').textContent(), prompt)
    }
    await page.getByRole('checkbox', { name: 'Auto-save new results' }).uncheck()
    await snap('library')
  }
  const remove = process.argv.includes('--clear-test-model')
  if (remove) {
    const inventory = () =>
      page.evaluate(async () => ({
        stored: (await indexedDB.databases()).some(({ name }) => name === 'bonsai-image-v1'),
        cached: await caches.has('bonsai-image-v1'),
        workflows: Object.keys(localStorage)
          .filter((key) => key.startsWith('modiff.website.document.'))
          .sort(),
      }))
    const before = await inventory()
    assert(before.stored || before.cached)
    await page.getByRole('link', { name: 'Playground', exact: true }).click()
    await page.locator('.model summary').click()
    await button('Remove cached model').click()
    await button('Remove model').click()
    await page.getByText(/Bonsai weights removed/).waitFor()
    assert.deepEqual(await inventory(), { stored: false, cached: false, workflows: before.workflows })
  }
  assert.deepEqual(messages, [])
  const record = {
    build: buildId(),
    firstSize,
    elapsedMs: elapsed,
    repeats,
    bytes: bytes.length,
    sha256: hash,
    domains: [...domains],
    input: result.slice(0, 2),
    inputSha256: result[3],
    testModelRemoved: remove,
    browser: ctx.browser().version(),
  }
  await finish?.()
  await fs.writeFile(output + '/record.json', JSON.stringify(record, null, 2))
  console.log('Live UI and Studio passed', record)
} catch (error) {
  if (page) await page.screenshot({ path: output + '/failure.png', fullPage: true }).catch(() => {})
  throw error
} finally {
  await ctx?.close()
  if (app) await app.close()
}
