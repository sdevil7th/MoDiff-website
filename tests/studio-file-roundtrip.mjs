// Additional production file and recovery checks. No actual model downloads.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { preview } from 'vite'
import { chromium } from 'playwright'
import { browserOptions, buildId } from './browser-options.mjs'

const port = 4989
const base = 'http://127.0.0.1:' + port
const server = await preview({ preview: { host: '127.0.0.1', port, strictPort: true } })
let browser
try {
  browser = await chromium.launch(browserOptions())
  const page = await browser.newPage({ viewport: { width: 1480, height: 960 }, acceptDownloads: true })
  page.setDefaultTimeout(15000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('websocket', () => errors.push('Unexpected socket'))
  await page.route('**/*', (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (['blob:', 'data:'].includes(url.protocol)) return route.continue()
    if (url.origin === base && request.method() === 'GET') return route.continue()
    errors.push('Unexpected request to ' + url.origin)
    return route.abort()
  })
  const frame = page.frameLocator('iframe')
  const id = (s) => frame.getByTestId(s)
  const button = (name) => frame.getByRole('button', { name, exact: true }).first()
  const prompt = frame.getByRole('textbox', { name: 'Prompt *', exact: true })
  const nodes = frame.locator('.react-flow__node')
  const draft = 'Mountains in morning light'
  await page.goto(base + '/app/')
  await id('workflow-task-text_to_image').click()
  await id('web-readiness').waitFor()
  await prompt.fill(draft)
  await prompt.blur()
  await id('topbar-save-workflow').click()
  await button('Workflow library').click()
  await button('My workflows').click()
  await button('Text to image').waitFor()
  await id('topbar-new-workflow').click()
  await button('Close').click()
  await button('Text to image').click()
  await prompt.waitFor()
  assert.equal(await prompt.inputValue(), draft)
  await button('Workflow library').click()
  await id('topbar-export').click()
  await id('topbar-export-workflow-package').click()
  const download = page.getByRole('button', { name: 'Download workflow' })
  const [file] = await Promise.all([page.waitForEvent('download'), download.click()])
  const buffer = await readFile(await file.path())
  if (await download.isVisible()) await page.keyboard.press('Escape')
  await id('topbar-new-workflow').click()
  await id('task-launcher').waitFor()
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), button('Import workflow file').click()])
  await chooser.setFiles({ name: 'draft.json', mimeType: 'application/json', buffer })
  await prompt.waitFor()
  await id('web-readiness').waitFor()
  assert.equal(await prompt.inputValue(), draft)
  assert.equal(await nodes.count(), 4)
  assert.equal(await id('studio-run').isDisabled(), true)

  await id('topbar-new-workflow').click()
  await id('workflow-task-image_to_image').click()
  await id('studio-run-readiness').waitFor()
  assert.equal(await id('studio-run').isDisabled(), true)
  await id('studio-run-readiness').click()
  await frame.getByRole('heading', { name: 'Full graph runs require MoDiff desktop.', exact: true }).waitFor()
  await page.keyboard.press('Escape')
  await button('Choose model').click()
  await frame.getByText(/This task requires desktop MoDiff/).waitFor()
  assert.equal(await id('browser-model').count(), 0)
  await page.keyboard.press('Escape')
  await page.setViewportSize({ width: 320, height: 680 })
  await button('More toolbar actions').click()
  await id('topbar-models').waitFor()
  assert.equal(await frame.locator('html').evaluate((root) => root.scrollWidth <= innerWidth), true)
  assert.deepEqual(errors, [])
  console.log(JSON.stringify({ build: buildId(), workflowFiles: 'passed', desktopOnly: 'passed' }))
} finally {
  await browser?.close()
  await server.close()
}
