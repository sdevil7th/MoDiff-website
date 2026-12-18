// Exercise My workflows in the production UI and simulate a late autosave
// through its local transport. No model or desktop service required.
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { preview } from 'vite'
import { browserOptions, buildId } from './browser-options.mjs'

const port = 4996
const origin = 'http://127.0.0.1:' + port
const server = await preview({ preview: { host: '127.0.0.1', port, strictPort: true } })
let browser
try {
  browser = await chromium.launch(browserOptions())
  const context = await browser.newContext({ viewport: { width: 1480, height: 960 }, acceptDownloads: false })
  const page = await context.newPage()
  page.setDefaultTimeout(12000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('websocket', () => errors.push('Unexpected socket'))
  page.on('download', () => errors.push('Unexpected download'))
  await context.route('**/*', (route) => {
    const req = route.request()
    const url = new URL(req.url())
    if (['blob:', 'data:'].includes(url.protocol)) return route.continue()
    if (url.origin === origin && req.method() === 'GET' && !/\.wasm$/.test(url.pathname)) return route.continue()
    errors.push('Unexpected request ' + req.method() + ' ' + url.origin + url.pathname)
    return route.abort()
  })

  const frame = page.frameLocator('iframe')
  const button = (name) => frame.getByRole('button', { name, exact: true })
  const saved = frame.getByTestId('my-workflows')
  const actions = (title) => button('Actions for ' + title)
  const row = (title) => saved.getByTitle(title, { exact: true })
  const prompt = frame.getByRole('textbox', { name: 'Prompt *', exact: true })
  const original = 'Landscape study'
  const copy = original + ' copy'
  const first = 'Snow-covered mountains above a lake'
  const second = 'Sea cliffs beneath a clear sky'
  const inspect = async (text) => {
    await frame.getByTestId('web-readiness').waitFor()
    await prompt.waitFor()
    assert.equal(await prompt.inputValue(), text)
    assert.equal(await frame.locator('.react-flow__node').count(), 4)
  }
  const save = async (text) => {
    await prompt.fill(text)
    await prompt.blur()
    await frame.getByTestId('topbar-save-workflow').click()
  }
  const openLibrary = async () => {
    await frame.getByTestId('topbar-save-workflow').waitFor()
    const rail = button('Workflow library')
    if ((await rail.getAttribute('aria-expanded')) !== 'true') await rail.click()
    await button('My workflows').click()
    await saved.waitFor()
  }
  const action = async (title, name) => {
    await actions(title).click()
    await frame.getByRole('menuitem', { name, exact: true }).click()
  }

  await page.goto(origin + '/app/')
  await frame.getByTestId('workflow-task-text_to_image').click()
  await frame.getByTestId('web-readiness').waitFor()
  await save(first)
  await openLibrary()
  await action('Text to image', 'Rename')
  const rename = frame.getByRole('textbox', { name: 'Rename Text to image' })
  await rename.fill(original)
  await rename.press('Enter')
  await actions(original).waitFor()
  await button(original).waitFor()
  assert.equal(await actions('Text to image').count(), 0)

  await action(original, 'Duplicate')
  await frame.getByRole('tab', { name: /Landscape study copy/ }).waitFor()
  await inspect(first)
  await save(second)
  await actions(copy).waitFor()
  await button(copy).waitFor()
  assert.equal(await saved.locator('[data-testid^="saved-workflow-"]').count(), 2)
  await page.reload()
  await openLibrary()
  await row(original).click()
  await inspect(first)
  await row(copy).click()
  await inspect(second)

  await action(original, 'Delete')
  const confirmation = frame.getByRole('dialog')
  await confirmation.getByRole('button', { name: 'Cancel' }).click()
  await actions(original).waitFor()
  await action(original, 'Delete')
  await confirmation.getByRole('button', { name: 'Delete', exact: true }).click()
  await actions(original).waitFor({ state: 'detached' })
  await page.reload()
  await openLibrary()
  await row(copy).click()
  await inspect(second)
  assert.equal(await saved.locator('[data-testid^="saved-workflow-"]').count(), 1)
  assert.equal(await actions(original).count(), 0)
  assert.equal(await actions('Text to image').count(), 0)
  // Simulate a queued autosave arriving after an explicit Save, without
  // depending on browser shutdown timing or the current tab's session state.
  const result = await frame.locator('body').evaluate(async () => {
    const request = window.modiffLocalTransport.fetch
    const path = '/workflows/late-autosave'
    const put = async (intent, title) => {
      const response = await request(path, {
        method: 'PUT',
        body: JSON.stringify({ title, intent, snapshot: { nodes: [], edges: [], title } }),
      })
      return response.json()
    }
    const draft = await put('draft', 'Draft')
    const saved = await put('saved', 'Saved')
    const late = await put('draft', 'Updated')
    const listed = (await (await request('/workflows')).json()).workflows.find((w) => w.id === saved.id)
    const read = await (await request(path)).json()
    const invalid = await request(path, {
      method: 'PUT',
      body: JSON.stringify({ intent: 'other', snapshot: { nodes: [], edges: [] } }),
    })
    return [draft.intent, saved.intent, late.intent, listed.intent, read.intent, read.snapshot.title, read.revision, invalid.status]
  })
  assert.deepEqual(result, ['draft', 'saved', 'saved', 'saved', 'saved', 'Updated', 3, 400])
  const fresh = await context.newPage()
  await fresh.goto(origin + '/app/')
  const studio = fresh.frameLocator('iframe')
  await studio.getByRole('button', { name: 'Open saved workflow', exact: true }).click()
  await studio.getByRole('button', { name: 'My workflows', exact: true }).click()
  await studio.getByTestId('saved-workflow-late-autosave').getByTitle('Updated', { exact: true }).waitFor()
  assert.deepEqual(errors, [])
  console.log(JSON.stringify({ build: buildId(), documents: 'passed', reloads: 2, downloads: 0 }))
} finally {
  await browser?.close()
  await server.close()
}
