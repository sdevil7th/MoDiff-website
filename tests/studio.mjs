import { browserOptions } from './browser-options.mjs'
// Exercise the actual release application in the same sandbox as the website.
// Run after node scripts/studio.mjs. No model, desktop server or live URL needed.
import assert from 'node:assert/strict'
import { createReadStream, existsSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { extname, resolve, sep } from 'node:path'
import { chromium } from 'playwright'

const mime = {
  '.css': 'text/css',
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
  '.svg': 'image/svg+xml',
}
const errors = []
const assets = process.env.MODIFF_TEST_DIST === '1' ? 'dist' : 'public'
const server = createServer((req, res) => {
  const { pathname } = new URL(req.url, 'http://localhost')
  if (pathname === '/') {
    // Simulate a private host using a real session cookie, with no injected request headers.
    res.setHeader('Set-Cookie', 'studio-test=active; HttpOnly; SameSite=Strict; Path=/studio/')
    res.setHeader('content-type', 'text/html')
    res.end(
      '<!doctype html><body style="margin:0"><iframe style="width:100%;height:100vh;border:0" sandbox="allow-same-origin allow-scripts allow-downloads" src="/studio/index.html"></iframe><script>window.events=[];window.addEventListener("message",e=>window.events.push(e.data.type))</script>',
    )
    return
  }
  if (pathname.endsWith('.bin') && req.headers.cookie !== 'studio-test=active') {
    res.writeHead(401).end()
    return
  }
  const file = resolve(assets, '.' + pathname)
  if (
    req.method !== 'GET' ||
    !/^\/(?:studio|gallery)\/[\w./-]+$/.test(pathname) ||
    !file.startsWith(resolve(assets) + sep) ||
    !existsSync(file) ||
    !statSync(file).isFile()
  ) {
    errors.push('Unexpected request ' + pathname)
    res.writeHead(404).end()
    return
  }
  res.setHeader('content-type', mime[extname(file)] || 'application/octet-stream')
  createReadStream(file).pipe(res)
})

const browser = await chromium.launch(browserOptions())
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const base = 'http://127.0.0.1:' + server.address().port

try {
  const page = await browser.newPage({ viewport: { width: 1480, height: 960 } })
  page.setDefaultTimeout(12_000)
  page.on('websocket', () => errors.push('WebSocket opened'))
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text().slice(0, 200))
  })
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (url.origin === base || ['blob:', 'data:'].includes(url.protocol)) return route.continue()
    errors.push('Unexpected outbound request to ' + url.origin)
    return route.abort()
  })

  const editor = page.frameLocator('iframe')
  const button = (name) => editor.getByRole('button', { name, exact: true }).first()
  const nodes = editor.locator('.react-flow__node')
  const ready = () => page.waitForFunction(() => window.events.includes('modiff:studio-ready'))
  const nodesUrl = base + '/studio/nodes.bin'
  assert.equal((await fetch(nodesUrl)).status, 401)
  const catalog = page.waitForResponse(nodesUrl)
  await page.goto(base)
  assert.equal((await catalog).status(), 200, 'Studio should load protected snapshots with its session cookie')
  await ready()
  await button('Close').click()
  await editor.getByRole('dialog').waitFor({ state: 'hidden' })
  await button('Node library').click()
  await button('Media Input Detect local media').click()
  await nodes.filter({ hasText: 'Media Input' }).first().waitFor()
  await button('Node library').click()
  await button('New').click()
  await editor.getByTestId('workflow-task-text_to_image').click()
  const prompt = editor.getByRole('textbox', { name: 'Prompt *', exact: true })
  await prompt.waitFor()
  assert.match(await prompt.inputValue(), /teapot/)
  assert.equal(await nodes.count(), 4)
  assert.equal(await editor.getByTestId('studio-run').isDisabled(), true)
  await button('Templates').click()
  await button('All templates 217').waitFor()
  await button('Open workflow').click()
  await editor.locator('#browser-editor-note').waitFor()
  await button('Generate in Playground').click()
  await page.waitForFunction(() => window.events.includes('modiff:generate'))
  await page.keyboard.press('Escape')
  await editor.getByRole('dialog').waitFor({ state: 'hidden' })

  // The PNG is sent from the embedding page on an explicit action. Exercise
  // the integration, canvas fit, and narrow viewport with a nonempty graph.
  await page.setViewportSize({ width: 390, height: 690 })
  await page.evaluate(async () => {
    const canvas = document.createElement('canvas')
    canvas.width = 512
    canvas.height = 512
    const blob = await new Promise((done) => canvas.toBlob(done))
    const editor = document.querySelector('iframe').contentWindow.modiffAuthoring
    if (editor.version !== 1) throw Error('Wrong Studio API version')
    await editor.addPng(blob, { newWorkflow: true })
  })
  await button('Open workspace').waitFor()
  await editor.locator('.react-flow__node img[src^="blob:"]').waitFor()
  assert.equal(await nodes.count(), 3)
  await editor.getByRole('tab', { name: /Text to image/ }).waitFor()
  await page.setViewportSize({ width: 1480, height: 960 })
  const width = editor.getByRole('textbox', { name: 'Resize Width' })
  await width.fill('896')
  await width.press('Enter')
  await editor.getByRole('button', { name: /Save Load Image/ }).click()
  await button('Workflow library').click()
  await button('My workflows').click()
  await button('Load Image → Resize → Preview Image').waitFor()
  const state = await editor.locator('body').evaluate(async () => {
    const { fetch } = window.modiffLocalTransport
    if (fetch === window.fetch || window.modiffLocalTransport.OfflineSocket === window.WebSocket)
      throw Error('Global network methods replaced')
    localStorage.setItem('unrelated', 'unrelated-secret')
    const list = await (await fetch('/workflows')).json()
    return {
      saved: list.workflows.filter((item) => item.intent === 'saved').length,
      noLeak: !JSON.stringify(list).includes('unrelated-secret'),
      rejected: (await fetch('/workflows/unrelated')).status,
      outside: (await fetch('https://example.invalid/no-network')).status,
      unavailable: (await fetch('/graph', { method: 'POST', body: '{}' })).status,
    }
  })
  assert.deepEqual(state, { saved: 1, noLeak: true, rejected: 404, outside: 409, unavailable: 409 })
  assert.deepEqual(errors, [])
  console.log(
    'Verified protected Studio snapshots, authoring, PNG handoff, narrow layout, local save and offline boundaries.',
  )
} finally {
  await browser.close()
  server.close()
}
