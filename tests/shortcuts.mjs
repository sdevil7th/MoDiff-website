// Website-only selection actions. No DOM reads of prompt values in the host.
import { chromium } from 'playwright'
import { preview } from 'vite'
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { browserOptions } from './browser-options.mjs'
const port = 4864,
  base = 'http://127.0.0.1:' + port
const server = await preview({ preview: { host: '127.0.0.1', port, strictPort: true } })
const browser = await chromium.launch(browserOptions())
const page = await browser.newPage({ viewport: { width: 1480, height: 970 } })
page.setDefaultTimeout(12000)
const errors = []
const out = 'output/playwright/shortcuts/'
await mkdir(out, { recursive: true })
page.on('pageerror', (e) => errors.push(e.message))
page.on('request', (r) => {
  const u = new URL(r.url())
  if (u.protocol === 'https:' || r.url().includes('.worker-')) errors.push(u.pathname)
})
const frame = page.frameLocator('iframe')
const button = (name) => page.getByRole('button', { name, exact: true })
const local = (name) => frame.getByRole('button', { name, exact: true })
const shot = (name) => page.screenshot({ path: out + name + '.png' })
try {
  await page.goto(base + '/app/')
  await frame.getByRole('button', { name: /^Text to image/ }).click()
  const prompt = frame.locator('.react-flow__node').getByRole('textbox', { name: 'Prompt *', exact: true })
  await prompt.waitFor()
  await frame.getByText('Preparing workflow', { exact: true }).waitFor({ state: 'hidden' })
  await prompt.click()
  await prompt.fill('Amber lamp in an old library')
  await prompt.blur()
  const use = local('Use prompt in browser')
  await use.waitFor({ timeout: 6000 })
  await shot('prompt')
  await use.click()
  assert.equal(await page.locator('.quote').textContent(), 'Amber lamp in an old library')
  await button('Use prompt').click()
  assert.equal(await page.getByLabel('Prompt', { exact: true }).inputValue(), 'Amber lamp in an old library')
  await button('Close generator').click()
  await page.getByRole('link', { name: 'Playground', exact: true }).click()
  await button('Use in Studio').click()
  await page.getByText(/Image added to a new workflow/).waitFor()
  const node = frame
    .locator('.react-flow__node')
    .filter({ hasText: 'Media Input' })
    .filter({ has: frame.locator('img[src^="blob:"]') })
    .first()
  await node.getByText('Media Input', { exact: true }).first().click()
  const edit = local('Open image in browser tools')
  await edit.waitFor()
  await shot('image')
  await edit.click()
  await page.locator('.panel-picture img[src^="blob:"]').waitFor()
  assert.deepEqual(
    await page.locator('.panel-picture img').evaluate(async (img) => {
      await img.decode()
      return [img.naturalWidth, img.naturalHeight]
    }),
    [2592, 1728],
  )
  await button('Describe image').click()
  await button('Run on device').waitFor()
  await page.keyboard.press('Escape')
  await button('Close generator').click()
  await page.setViewportSize({ width: 390, height: 844 })
  await page.waitForTimeout(250)
  const rect = await edit.boundingBox()
  assert(rect && rect.x >= 0 && rect.x + rect.width <= 390)
  await shot('mobile')
  await page.setViewportSize({ width: 1480, height: 970 })
  await local('New').first().click()
  await frame.getByTestId('workflow-task-image_to_image').click()
  const input = frame.locator('.react-flow__node').filter({ hasText: 'Media Input' }).first()
  await input.waitFor()
  await frame.getByText('Preparing workflow', { exact: true }).waitFor({ state: 'hidden' })
  await input.getByText('Media Input', { exact: true }).first().click()
  const insert = local('Insert browser image')
  await insert.click()
  await button('Insert image').waitFor()
  await page.keyboard.press('Escape')
  assert.equal(await input.locator('img[src^="blob:"]').count(), 0)
  await insert.click()
  await button('Insert image').click()
  await input.locator('img[src^="blob:"]').first().waitFor()
  await frame.locator('.react-flow__pane').click({ position: { x: 30, y: 40 } })
  await page.keyboard.press('ControlOrMeta+z')
  await input.locator('img[src^="blob:"]').first().waitFor({ state: 'detached' })
  assert.deepEqual(errors, [])
  console.log(
    'Passed native prompt, PNG tools and insert shortcuts, cancel, Undo, narrow toolbar and offline checks.',
  )
} catch (e) {
  await shot('failure')
  throw e
} finally {
  await browser.close()
  server.httpServer.close()
}
