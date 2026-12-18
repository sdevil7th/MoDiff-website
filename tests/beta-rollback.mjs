// Exercise only verified local releases. Reuse one isolated browser profile and origin throughout.
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { preview } from 'vite'
import { browserOptions, buildId } from './browser-options.mjs'
import pkg from '../package.json' with { type: 'json' }

const [, , previous, candidate = 'dist'] = process.argv
assert(previous, 'Pass an extracted rollback site and an optional candidate path')
const releases = new Map([
  ['3dc3f6bd81f961a4bca6e888ead409ac2dee41519d771c9c0c7901355f8ea037', '0.4.0-beta.9'],
  ['b7d3f1690132c950e6f39f715d22beedeba05f525fa7a6b21c1a879644d3599b', '0.4.0-beta.8'],
  ['2ff52f4ac4c95f999a1e0df8878565f57c55712bf13c5b311bc01218e254be0e', '0.4.0-beta.7'],
  ['adf509f6317aa4d5ce375eaecf4a3213bde278651dc790f147a220af2b2991bc', '0.4.0-beta.5'],
  ['4b40dd35311b7681f587ccc0c9ced544eeba1e13c667d89ee563ac44accc072a', '0.4.0-beta.3'],
  ['463814d2087663b79c3fae71030b44072348e3afa40c9e6c5c23f3c6822a0ae7', null],
  ['81d81c03b83adc0971958989f2bd5c7e6e8bb877984fd2fb8f15e2c5210be942', '0.4.0-beta.1'],
  ['d9f4ebc2ec52ef5c07fd8019058b7783fc1d21f13743d768dc2c43d675827653', '0.4.0-beta.2'],
])
const earlier = releases.get(buildId(previous))
assert.notEqual(earlier, undefined, 'Unrecognized previous build')
const port = 4898
const base = 'http://127.0.0.1:' + port
const browser = await chromium.launch(browserOptions())
let server
try {
  const page = await browser.newPage({ serviceWorkers: 'block', viewport: { width: 1480, height: 960 } })
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.context().route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (url.origin === base || ['blob:', 'data:'].includes(url.protocol)) return route.continue()
    errors.push('External request to ' + url.origin)
    return route.abort()
  })
  await page.addInitScript(() => Object.defineProperty(navigator, 'gpu', { value: undefined }))
  page.setDefaultTimeout(12000)
  const button = (name) => page.getByRole('button', { name, exact: true })
  const editor = page.frameLocator('iframe')
  const workflowPrompt = editor
    .locator('.react-flow__node')
    .getByRole('textbox', { name: 'Prompt *', exact: true })
  const switchSite = async (outDir) => {
    await page.goto('about:blank')
    await server?.close()
    server = await preview({ build: { outDir }, preview: { host: '127.0.0.1', port, strictPort: true } })
    await page.goto(base + '/playground/')
    await button('Open PNG').waitFor()
    const version = await page.evaluate(
      () => document.querySelector('meta[name="modiff-version"]')?.content ?? null,
    )
    assert.equal(version, outDir === candidate ? pkg.version : earlier)
  }
  const draft = 'Sunset reflections in the lake'
  const file = 'output/upscale/input.png'
  const save = async (title) => {
    await page.goto(base + '/playground/')
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), button('Open PNG').click()])
    await chooser.setFiles(file)
    await page.getByRole('heading', { name: 'Imported image' }).waitFor()
    await button('Save to Library').click()
    await page.getByLabel('Title', { exact: true }).fill(title)
    await page.getByLabel('Prompt for reuse').fill('Saved in ' + title)
    await button('Save image').click()
    await page.getByRole('dialog').waitFor({ state: 'hidden' })
  }
  const read = async (title) => {
    await page.goto(base + '/library/')
    await button('Open ' + title + ' in Playground').click()
    assert.equal(await page.getByLabel('Prompt', { exact: true }).inputValue(), 'Saved in ' + title)
    const [download] = await Promise.all([page.waitForEvent('download'), button('Download PNG').click()])
    const bytes = await readFile(await download.path())
    await download.delete()
    return createHash('sha256').update(bytes).digest('hex')
  }
  const savedEntry = async () => {
    const library = editor.getByRole('button', { name: 'Workflow library', exact: true })
    const mine = editor.getByRole('button', { name: 'My workflows', exact: true })
    await library.waitFor()
    if (!(await mine.isVisible())) await library.click()
    await mine.click()
    const saved = editor.getByRole('button', { name: 'Text to image', exact: true })
    await saved.waitFor()
    return { library, mine, saved }
  }
  const checkDraft = async () => {
    await page.goto(base)
    await workflowPrompt.waitFor()
    await editor.getByText('Preparing workflow', { exact: true }).waitFor({ state: 'hidden' })
    assert.equal(await workflowPrompt.inputValue(), draft)
    const { library, mine, saved } = await savedEntry()
    await saved.click()
    await workflowPrompt.waitFor()
    assert.equal(await workflowPrompt.inputValue(), draft)
    if (await mine.isVisible()) await library.click()
  }
  await switchSite(previous)
  await save('Before upgrade')
  const expected = createHash('sha256')
    .update(await readFile(file))
    .digest('hex')
  assert.equal(await read('Before upgrade'), expected)
  await page.goto(base)
  await editor.getByRole('button', { name: /^Text to image/ }).click()
  await workflowPrompt.waitFor()
  await editor.getByText('Preparing workflow', { exact: true }).waitFor({ state: 'hidden' })
  await workflowPrompt.click()
  await workflowPrompt.fill(draft)
  await workflowPrompt.blur()
  await editor.getByRole('button', { name: 'Use prompt in browser' }).waitFor()
  await editor.getByRole('button', { name: /Save Text to image/ }).click()
  // Wait for native save completion before navigating away from the editor.
  const { library } = await savedEntry()
  await library.click()
  await checkDraft()
  await switchSite(candidate)
  assert.equal(await read('Before upgrade'), expected)
  await checkDraft()
  await save('During beta')
  assert.equal(await read('During beta'), expected)
  await switchSite(previous)
  for (const title of ['Before upgrade', 'During beta']) assert.equal(await read(title), expected)
  await checkDraft()
  assert.deepEqual(errors, [])
  console.log(
    'Upgrade and rollback retained saved Studio prompt, Library image bytes and prompts.',
    buildId(candidate),
  )
} catch (error) {
  const page = browser.contexts()[0]?.pages()[0]
  console.log(
    (
      await page
        ?.frameLocator('iframe')
        .locator('body')
        .ariaSnapshot({ timeout: 1500 })
        .catch(() => '')
    )?.slice(0, 2200),
  )
  throw error
} finally {
  await browser.close()
  await server?.close()
}
