// Run against the packaged five-workflow build. The private runner can also
// exercise the hosted invite site. Neither mode needs fixtures or model data.
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { chromium } from 'playwright'
import { browserOptions, buildId } from './browser-options.mjs'
import { hosted, privateBrowser, protect } from './private-origin.mjs'
import { dev, checkSocket } from './dev-server.mjs'

const dist = hosted ? 'dist' : process.env.MODIFF_UI_DIST || 'dist'
const out = (dev?.dir || 'output/playwright') + '/invite' + (hosted ? '-private' : '')
const allowed = ['depth_estimation', 'image_to_text', 'text_to_audio', 'text_to_image', 'text_to_video']
const desktop = ['edit_image', 'multi_image_reference_edit']
const ownerOnly = /Qwen[- ]Image[- ]2\.1|Qwen Research License|Private research evaluation/i
const button = (root, name) => root.getByRole('button', { name, exact: true }).first()
const errors = []
let server, browser, page
await mkdir(out, { recursive: true })
try {
  if (!hosted && !dev) {
    const { preview } = await import('vite')
    server = await preview({ build: { outDir: dist }, preview: { host: '127.0.0.1', port: 0 } })
  }
  const origin = dev?.origin || hosted || 'http://127.0.0.1:' + server.httpServer.address().port
  browser = await chromium.launch(browserOptions())
  const context = await browser.newContext({
    ...privateBrowser,
    serviceWorkers: 'block',
    acceptDownloads: true,
    viewport: { width: 1600, height: 1040 },
  })
  const finish = await protect(context, 'invite')
  await context.route('**/*', (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (['blob:', 'data:'].includes(url.protocol)) return route.fallback()
    if (url.origin === origin && request.method() === 'GET' && !/\.worker-|\.wasm$/.test(url.pathname))
      return route.fallback()
    errors.push('Unexpected request before consent')
    return route.abort()
  })
  page = await context.newPage()
  page.setDefaultTimeout(hosted ? 45000 : 15000)
  page.on('pageerror', () => errors.push('Uncaught page error'))
  checkSocket(page, errors)
  page.on('worker', () => errors.push('Unexpected worker'))
  const snap = (name) => page.screenshot({ path: out + '/' + name + '.png', animations: 'disabled' })
  const frame = page.frameLocator('iframe')
  const id = (name) => frame.getByTestId(name)
  const card = (task) => id('workflow-task-' + task)
  const nodes = frame.locator('.react-flow__node')
  const picker = frame.getByRole('dialog', { name: 'Choose model', exact: true })
  const select = button(nodes, 'Choose model')
  const run = id('studio-run')
  const filter = frame.getByText('Runs in browser', { exact: true })
  const startNew = async () => {
    await id('topbar-new-workflow').click()
    await id('task-launcher').waitFor()
  }
  const desktopOnly = async () => {
    await select.waitFor()
    await frame.getByText('Preparing workflow', { exact: true }).waitFor({ state: 'hidden' })
    assert.equal(await nodes.count(), 5)
    assert(await run.isDisabled())
    assert.equal(await id('web-readiness').count(), 0)
    await select.click()
    const notice = picker.getByText(/This task requires desktop MoDiff/)
    await notice.waitFor()
    await picker.getByText('Desktop only · catalog', { exact: true }).waitFor()
    for (const name of ['All supported', 'Browser compatible', 'Downloaded']) {
      await button(picker, name).click()
      await notice.waitFor()
      assert.equal(await picker.getByTestId('browser-model').count(), 0)
    }
    await page.keyboard.press('Escape')
    await picker.waitFor({ state: 'hidden' })
    assert(await run.isDisabled())
  }

  await page.goto(origin + '/app/')
  await card('text_to_image').waitFor()
  await filter.click()
  await card('depth_estimation').waitFor()
  const tasks = await frame
    .locator('[data-testid^="workflow-task-"]')
    .evaluateAll((els) => els.map((el) => el.dataset.testid.slice('workflow-task-'.length)).sort())
  assert.deepEqual(tasks, allowed)
  assert.equal(await page.locator('meta[name="modiff-edition"]').getAttribute('content'), 'invite')
  assert.doesNotMatch(await page.locator('body').innerText(), /invite beta|sign in required/i)
  assert.match(await page.locator('body').innerText(), /Web beta/i)
  await snap('starters')
  await button(frame, 'Browser models').click()
  await page.waitForURL(origin + '/models/')
  const tools = page.getByRole('region', { name: 'Available tools' })
  for (const name of [
    'Bonsai Image 2-bit',
    'SmolVLM 256M Instruct',
    'Depth Anything V2 Small',
    'Wan 2.1 T2V 1.3B',
    'ACE-Step 1.5 XL Turbo',
  ])
    await tools.getByRole('link', { name, exact: true }).waitFor()
  assert.doesNotMatch(await tools.innerText(), ownerOnly)
  assert.equal(await tools.locator('a[href*="qwen" i]').count(), 0)
  assert.equal(await tools.getByRole('heading', { name: 'Image editing' }).count(), 0)
  await page.getByRole('link', { name: 'Studio', exact: true }).first().click()
  await page.waitForURL(origin + '/app/')
  await card('depth_estimation').waitFor()
  await filter.click()

  for (const task of desktop) {
    await frame.getByPlaceholder('Search workflows and actions').fill('edit')
    assert.match(await card(task).innerText(), /Edit here · Run on desktop/)
    await card(task).click()
    await desktopOnly()

    // Reproduce a private selection without activating a GPU or accepting terms.
    // The dimensions and steps are real native edits. Only the site's separate
    // local selection flag is synthetic, keyed by the exported Model Setup ID.
    const fields = task === 'edit_image' ? ['width', 'height', 'num_inference_steps'] : ['num_inference_steps']
    const input = (key) => nodes.locator('input[id$=":' + key + '"]')
    const target = (key) => (key === 'num_inference_steps' ? '8' : '512')
    for (const key of fields) {
      await input(key).fill(target(key))
      await input(key).blur()
      assert.equal(await input(key).inputValue(), target(key))
    }
    await button(page, 'Export draft').click()
    const [file] = await Promise.all([page.waitForEvent('download'), button(page, 'Download workflow').click()])
    const buffer = await readFile(await file.path())
    const share = JSON.parse(buffer)
    assert.equal(share.apiGraph, null)
    assert.doesNotMatch(buffer.toString(), ownerOnly)
    const checkEdit = (graph) => {
      assert.equal(graph.edges.length, 11)
      const blocks = graph.nodes.map((node) => node.data.blockInstanceV2).filter(Boolean)
      const denoise = blocks.find((block) =>
        block.effectiveGraph.nodes.some((node) => node.data.action === 'Denoise'),
      )
      for (const key of fields) {
        const values = Object.entries(denoise.values).filter(([field]) => field.endsWith(':' + key))
        assert.deepEqual(
          values.map(([, value]) => Number(value)),
          [Number(target(key))],
        )
      }
    }
    checkEdit(share.graph)
    const loaders = share.graph.nodes.filter((n) =>
      n.data.blockInstanceV2?.effectiveGraph.nodes.some((inner) => inner.data.action === 'ModelsLoader'),
    )
    assert.equal(loaders.length, 1)
    const modelId = loaders[0].id
    const choice = 'modiff.web.choice.1.' + task + '.' + modelId
    await page.evaluate((key) => localStorage.setItem(key, 'selected'), choice)
    if (await button(page, 'Download workflow').isVisible()) await page.keyboard.press('Escape')
    await startNew()
    const [chooser] = await Promise.all([
      page.waitForEvent('filechooser'),
      button(frame, 'Import workflow file').click(),
    ])
    await chooser.setFiles({ name: task + '.json', mimeType: 'application/json', buffer })
    await desktopOnly()
    await id('topbar-save-workflow').click()
    const mine = button(frame, 'My workflows')
    if (!(await mine.isVisible())) await button(frame, 'Workflow library').click()
    await mine.click()
    await button(frame, 'Imported workflow').waitFor()
    await button(frame, 'Workflow library').click()
    await page.reload()
    await desktopOnly()
    assert.equal(await nodes.filter({ hasText: 'Model Setup' }).getAttribute('data-id'), modelId)
    for (const key of fields) assert.equal(await input(key).inputValue(), target(key))
    const restored = await frame.locator('body').evaluate(() => {
      const bridge = window.modiffAuthoring
      return bridge.exportWorkflow(bridge.inspect().token).graph
    })
    checkEdit(restored)
    // A same-origin review request from the legitimate iframe must fail even if
    // the toolbar were bypassed. This action must never expose consent or Run.
    await frame.locator('body').evaluate(() => parent.postMessage({ type: 'modiff:review' }, location.origin))
    const review = page.getByRole('dialog', { name: 'Run in browser' })
    await review
      .getByRole('alert')
      .filter({ hasText: /desktop/i })
      .waitFor()
    assert.doesNotMatch(await review.innerText(), ownerOnly)
    assert.equal(await button(review, 'Run on device').count(), 0)
    assert.equal(await review.getByRole('checkbox').count(), 0)
    await snap(task)
    await button(review, 'Back to Studio').click()
    await review.waitFor({ state: 'hidden' })
    if (task !== desktop.at(-1)) await startNew()
  }
  await finish?.()
  assert.deepEqual(errors, [])
  const result = {
    ...(dev ? { development: dev.origin, edition: dev.edition } : { build: buildId(dist) }),
    platform: process.platform,
    browser: browser.version(),
    origin,
    tasks,
    desktop,
    errors,
  }
  await writeFile(
    hosted ? 'output/private/invite-result.json' : out + '/record.json',
    JSON.stringify(result, null, 2),
  )
  console.log('Invite selection, Models, import, reload and blocked review passed', result)
} catch (error) {
  await page?.screenshot({ path: out + '/failure.png' }).catch(() => {})
  throw error
} finally {
  await browser?.close()
  await server?.close()
}
