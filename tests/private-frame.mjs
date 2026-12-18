// Run locally against the built site. Private runs use the runner's site-only access.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { chromium } from 'playwright'
import { browserOptions, buildId } from './browser-options.mjs'
import { hosted, policyFailures, privateBrowser, protect } from './private-origin.mjs'

const errors = []
const host = '127.0.0.1'
const origin = (server) => 'http://' + host + ':' + server.address().port
// This origin receives an empty browser request. The test attaches an iframe
// in memory so the server never needs the Site address or its authorization.
const other = createServer((req, res) => {
  if (req.headers.authorization || req.headers['oai-sites-authorization'] || req.headers.cookie)
    errors.push('Unexpected credentials on the second origin')
  res.writeHead(200, { 'Content-Type': 'text/html', 'Cache-Control': 'no-store' })
  res.end('<!doctype html><body></body>')
})
let preview, browser
try {
  other.listen(0, host)
  await once(other, 'listening')
  if (!hosted) {
    const vite = await import('vite')
    preview = await vite.preview({ preview: { host, port: 0 } })
  }
  const site = hosted || origin(preview.httpServer)
  const parent = origin(other)
  assert.notEqual(site, parent)
  browser = await chromium.launch(browserOptions())
  const ctx = await browser.newContext({ ...privateBrowser, serviceWorkers: 'block' })
  ctx.setDefaultTimeout(hosted ? 75000 : 15000)
  const finish = await protect(ctx, 'framing')
  await ctx.route('**/*', (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (['data:', 'blob:'].includes(url.protocol)) return route.fallback()
    if ([site, parent].includes(url.origin) && request.method() === 'GET') return route.fallback()
    errors.push('Unexpected browser request')
    return route.abort()
  })
  const result = { build: buildId(), platform: process.platform, browser: browser.version(), blocked: [], errors }
  const embed = async (page, path) => {
    await page.goto(parent + '/')
    await page.evaluate((src) => {
      const frame = document.createElement('iframe')
      frame.onload = () => frame.setAttribute('data-settled', '')
      frame.src = src
      document.body.appendChild(frame)
    }, site + path)
    await page.locator('iframe[data-settled]').waitFor({ state: 'attached' })
  }
  const studio = (page) => page.frameLocator('iframe').getByRole('button', { name: /^Text to image/ })
  if (!hosted) {
    // Reproduce the old static host's behavior on loopback only. Without
    // frame-ancestors the real editor opens inside the unrelated origin.
    const control = await ctx.newPage()
    await control.route(site + '/studio/', async (route) => {
      const response = await route.fetch({ maxRedirects: 0 })
      const headers = response.headers()
      headers['content-security-policy'] = headers['content-security-policy'].replace(
        "; frame-ancestors 'self'",
        '',
      )
      await route.fulfill({ response, headers })
    })
    await embed(control, '/studio/')
    await studio(control).waitFor()
    result.unprotectedControlLoaded = true
    await control.close()
  }

  const shell = await ctx.newPage()
  const [root, editor] = await Promise.all([shell.goto(site + '/'), shell.waitForResponse(site + '/studio/')])
  for (const response of [root, editor]) {
    const path = new URL(response.url()).pathname
    assert.equal(response.status(), 200, path)
    // Chromium joins repeated response headers with a newline (for example,
    // Netlify's two Cache-Status fields). Reconstruct distinct field lines.
    const headers = new Headers((await response.headersArray()).map(({ name, value }) => [name, value]))
    assert.deepEqual(policyFailures(path, headers), [], path)
  }
  await studio(shell).waitFor()
  result.sameOriginStudio = true

  for (const path of ['/', '/studio/']) {
    const page = await ctx.newPage()
    const [blocked] = await Promise.all([
      page.waitForEvent(
        'console',
        (msg) => msg.type() === 'error' && msg.text().includes("frame-ancestors 'self'"),
      ),
      embed(page, path),
    ])
    assert(blocked.text().includes(site))
    assert.match(blocked.text(), /blocked/i)
    assert(!page.frames().some((frame) => frame.url() === site + path))
    result.blocked.push(path)
    await page.close()
  }
  assert.deepEqual(errors, [])
  await finish?.()
  if (hosted) await writeFile('output/private/framing-result.json', JSON.stringify(result, null, 2))
  console.log('Framing passed', result)
} finally {
  await browser?.close()
  await preview?.close()
  other.close()
}
