// Real guest profile on each machine. Stop at the platform's sign-in link.
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { chromium } from 'playwright'
import { browserOptions, buildId } from './browser-options.mjs'

const origin = process.argv[2]
assert.equal(process.argv.length, 3)
assert.match(origin, /^https:\/\/[a-z0-9.-]+\.chatgpt\.site$/)
const browser = await chromium.launch(browserOptions())
try {
  const ctx = await browser.newContext({ serviceWorkers: 'block' })
  const page = await ctx.newPage()
  const denied = []
  const unexpected = new Set()
  page.on('request', (request) => {
    const url = new URL(request.url())
    if (url.hostname.endsWith('.hf.co') || url.hostname === 'huggingface.co') unexpected.add('model')
    if (
      url.origin === origin &&
      request.resourceType() !== 'document' &&
      /^\/(assets|studio)\//.test(url.pathname)
    )
      unexpected.add('app asset')
  })
  for (const path of ['/', '/studio/', '/playground/', '/studio/nodes.bin']) {
    const response = await page.goto(origin + path, { waitUntil: 'domcontentloaded', timeout: 65000 })
    assert.equal(response.status(), 401, path)
    const signIn = page.getByRole('link', { name: 'Continue with ChatGPT', exact: true })
    await signIn.waitFor()
    const link = new URL(await signIn.getAttribute('href'), origin)
    assert.equal(link.origin, origin)
    assert.equal(link.pathname, '/signin-with-chatgpt')
    assert.equal(link.searchParams.get('return_to'), path)
    assert.equal(await page.locator('meta[name="modiff-version"], iframe[src="/studio/"]').count(), 0)
    denied.push(path)
  }
  assert.equal(unexpected.size, 0)
  const result = { platform: process.platform, browser: browser.version(), origin, denied, build: buildId() }
  await mkdir('output/private', { recursive: true })
  await writeFile('output/private/guest.json', JSON.stringify(result, null, 2))
  console.log('Signed-out browser and return paths verified', denied)
} finally {
  await browser.close()
}
