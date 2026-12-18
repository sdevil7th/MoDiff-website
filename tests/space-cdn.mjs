// Run the packaged Space offline. Emulate the redirects used by Static Spaces
// for large binary assets and verify that damaged catalogs cannot be opened.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright'
import { browserOptions } from './browser-options.mjs'

const site = 'https://sourav-das-modiff.static.hf.space'
const cdn = 'https://test.cdn.hf.co'
const root = 'output/production/'
const release = JSON.parse(await readFile(root + 'release.json', 'utf8'))
const files = new Map(release.spaceFiles.map((file) => ['/' + file.path, file]))
const browser = await chromium.launch(browserOptions())
try {
  const context = await browser.newContext({ offline: true, serviceWorkers: 'block' })
  const page = await context.newPage()
  page.setDefaultTimeout(15000)
  const requests = new Set()
  const errors = []
  let corrupt = false
  page.on('pageerror', () => errors.push('page error'))
  // Playwright routes may only receive the first request of a redirect.
  // Intercept each hop in Chrome, including the cross-origin CORS response.
  const session = await context.newCDPSession(page)
  await session.send('Fetch.enable', { patterns: [{ urlPattern: 'https://*' }] })
  session.on('Fetch.requestPaused', async ({ requestId, request }) => {
    const { origin, pathname } = new URL(request.url)
    const fulfill = (responseCode, headers, body = Buffer.alloc(0)) =>
      session.send('Fetch.fulfillRequest', {
        requestId, responseCode,
        responseHeaders: Object.entries(headers).map(([name, value]) => ({ name, value })),
        body: body.toString('base64'),
      })
    const file = files.get(pathname.endsWith('/') ? pathname + 'index.html' : pathname)
    if (!file || ![site, cdn].includes(origin) || request.method !== 'GET') {
      errors.push('unexpected request')
      return fulfill(404, {})
    }
    if (origin === site && /\.(?:bin|webp)$/.test(pathname) && file.bytes > 100000) {
      return fulfill(302, { location: cdn + pathname })
    }
    const body = await readFile(root + 'space/' + file.path)
    if (origin === cdn) {
      requests.add(pathname)
      if (Object.keys(request.headers).some((h) => /^(authorization|cookie|referer)$/i.test(h)))
        errors.push('credential or referrer on CDN')
      // Change the unused gzip timestamp, keeping the decompressed JSON identical.
      if (corrupt && pathname === '/studio/catalog.bin') body[4] ^= 1
    }
    return fulfill(200, { 'content-type': file.type, 'access-control-allow-origin': '*' }, body)
  })
  page.on('requestfailed', (r) => console.log('Failed',new URL(r.url()).pathname,r.failure()?.errorText))
  await page.goto(site + '/')
  const frame = page.frameLocator('iframe')
  await frame.getByTestId('workflow-task-text_to_image').waitFor()
  assert(requests.has('/studio/catalog.bin') && requests.has('/studio/nodes.bin'))
  await page.goto(site + '/playground/')
  await page.locator('.hero').evaluate((img) => img.decode())
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download PNG', exact: true }).click()
  const image = await download
  const png = await readFile(await image.path())
  assert.equal(png.toString('ascii', 1, 4), 'PNG')
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [2592, 1728])
  assert(requests.has('/gallery/pine-lake.webp'))
  await image.delete()
  corrupt = true
  await page.goto(site + '/studio/')
  const readCatalog = () => page.evaluate(async () => {
    try {
      return (await window.modiffLocalTransport.fetch('/model_capabilities')).status
    } catch (error) {
      return error.message
    }
  })
  assert.match(await readCatalog(), /Could not verify the Studio catalog/)
  corrupt = false
  assert.equal(await readCatalog(), 200)
  assert.deepEqual(errors, [])
  console.log('Verified Space CDN redirects, catalog integrity, retry and PNG export', release.build)
} finally {
  await browser.close()
}
