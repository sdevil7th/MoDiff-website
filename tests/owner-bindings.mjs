// Passive comparison with the unchanged private site. Never start a model.
import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { chromium } from 'playwright'
import { browserOptions, buildId } from './browser-options.mjs'
import { hosted, protect } from './private-origin.mjs'
import { betaOrigin } from './media-evidence.mjs'

assert.equal(hosted, betaOrigin, 'Only the owner evaluation site can have seven browser starters')
const edits = ['edit_image', 'multi_image_reference_edit']
const workflows = ['depth_estimation', ...edits, 'image_to_text', 'text_to_audio', 'text_to_image', 'text_to_video'].sort()
const browser = await chromium.launch(browserOptions())
try {
  const context = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 1600, height: 1040 } })
  const finish = await protect(context, 'owner-bindings')
  const errors = []
  await context.route('**/*', (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (['blob:', 'data:'].includes(url.protocol)) return route.fallback()
    if (url.origin === hosted && request.method() === 'GET' && !/\.worker-|\.wasm$/.test(url.pathname))
      return route.fallback()
    errors.push('Unexpected request')
    return route.abort()
  })
  const page = await context.newPage()
  page.on('pageerror', () => errors.push('Page error'))
  page.on('worker', () => errors.push('Worker started'))
  page.on('websocket', () => errors.push('Unexpected socket'))
  page.setDefaultTimeout(60000)
  await page.goto(hosted + '/app/')
  const frame = page.frameLocator('iframe')
  const card = (key) => frame.getByTestId('workflow-task-' + key)
  const picker = frame.getByRole('dialog', { name: 'Choose model', exact: true })
  await card('text_to_image').waitFor()
  await frame.getByText('Runs in browser', { exact: true }).click()
  await card('depth_estimation').waitFor()
  const tasks = await frame.locator('[data-testid^="workflow-task-"]')
    .evaluateAll((nodes) => nodes.map((node) => node.dataset.testid.slice('workflow-task-'.length)).sort())
  assert.deepEqual(tasks, workflows)
  for (const key of edits) {
    if (key !== edits[0]) await frame.getByTestId('topbar-new-workflow').click()
    await frame.getByPlaceholder('Search workflows and actions').fill('edit')
    await card(key).click()
    await frame.getByTestId('web-readiness').waitFor()
    await frame.getByText('Preparing workflow', { exact: true }).waitFor({ state: 'hidden' })
    assert(await frame.getByTestId('studio-run').isDisabled())
    await frame.locator('.react-flow__node').getByRole('button', { name: 'Choose model', exact: true }).first().click()
    await picker.getByRole('button', { name: 'Browser compatible', exact: true }).click()
    await picker.getByTestId('browser-model').getByText('Qwen-Image 2.1 Turbo', { exact: true }).waitFor()
    await page.keyboard.press('Escape')
    await picker.waitFor({ state: 'hidden' })
  }
  await finish()
  assert.deepEqual(errors, [])
  const report = { build: buildId(), origin: hosted, platform: process.platform, browser: browser.version(), tasks, edits, errors }
  await writeFile('output/private/owner-bindings-result.json', JSON.stringify(report, null, 2))
  console.log('Owner launcher and both editing pickers passed', report)
} finally {
  await browser.close()
}
