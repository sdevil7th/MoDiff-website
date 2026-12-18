// Actual protected bytes over a throttled browser connection. Use a disposable
// tester login on stdin. The separate Studio run covers the bundled worker.
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { browserOptions } from './browser-options.mjs'
import { hosted, privateBrowser, privateGet } from './private-origin.mjs'
import { testerName } from '../scripts/netlify-gate.mjs'
import { setTimeout as wait } from 'node:timers/promises'
import { readdirSync } from 'node:fs'

assert.equal(hosted, 'https://modiff.sourav-das.in')
assert(testerName.test(privateBrowser.httpCredentials.username), 'Use a disposable tester')
const mode = process.argv[3]
assert(process.argv[2] === '--private' && ['--slow', '--denied', '--revoke'].includes(mode))
const files = readdirSync('dist/assets').filter((file) => /^ort-wasm-simd-threaded-[\w-]+\.wasm$/.test(file))
assert.equal(files.length, 1)
const path = '/assets/' + files[0] + '.part/'
const hash = '06ba057753da3847e4c24f02d91ab133455b0817c69a44993a9a53a2146df9e3'
const denied = async (url, auth) => {
  const r = await privateGet(url, auth)
  assert.equal(r.status, 401)
  assert.equal((await r.arrayBuffer()).byteLength, 0)
  assert.match(r.headers.get('cache-control'), /no-store/)
}

for (const p of ['/app/', '/studio/', path + 0, path + 14]) await denied(p, mode === '--denied')
if (mode === '--denied') {
  console.log('Denied application, Studio and runtime pieces', process.platform)
} else {
  const browser = await chromium.launch(browserOptions())
  try {
    const ctx = await browser.newContext({ ...privateBrowser, serviceWorkers: 'block' })
    const page = await ctx.newPage()
    const start = await page.goto(hosted + '/robots.txt')
    assert.equal(start.status(), 200)
    assert.equal(page.url(), hosted + '/robots.txt')
    if (mode === '--revoke') {
      const status = (i) => page.evaluate(async (url) => {
        const r = await fetch(url, { redirect: 'error', cache: 'no-store', mode: 'same-origin' })
        const data = await r.arrayBuffer()
        return [r.status, data.byteLength]
      }, path + i)
      assert.deepEqual(await status(0), [200, 262144])
      console.log('Ready to revoke test session')
      let revoked = false
      for (let i = 0; i < 30; i++) {
        await wait(3000)
        const r = await privateGet('/robots.txt')
        await r.body?.cancel()
        if (r.status === 401) {
          revoked = true
          break
        }
        assert.equal(r.status, 200)
      }
      assert(revoked, 'Revoke the test session during the check')
      assert.deepEqual(await status(1), [401, 0])
      for (const url of ['/app/', '/studio/', path + 14]) await denied(url, true)
      console.log('Open Chrome session lost access on next part after revocation', process.platform)
    } else {
      const cdp = await ctx.newCDPSession(page)
      const limit = 32768
      await cdp.send('Network.enable')
      await cdp.send('Network.emulateNetworkConditionsByRule', {
        matchedNetworkConditions: [{ urlPattern: '', latency: 150, downloadThroughput: limit, uploadThroughput: -1 }],
      })
      const result = await page.evaluate(async (prefix) => {
        const digest = async (b) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', b)),
          (n) => n.toString(16).padStart(2, '0')).join('')
        const times = []
        const fragments = []
        const begin = performance.now()
        for (let i = 0; i < 15; i++) {
          const start = performance.now()
          const r = await fetch(prefix + i, {
            cache: 'no-store', mode: 'same-origin', redirect: 'error', signal: AbortSignal.timeout(40000),
          })
          if (r.status !== 200 || r.headers.get('x-modiff-part') !== i + '/15' ||
            !r.headers.get('cache-control')?.includes('no-store')) throw Error('Protected part rejected')
          const bytes = await r.arrayBuffer()
          if (bytes.byteLength > 262144 || await digest(bytes) !== r.headers.get('x-modiff-sha256'))
            throw Error('Incorrect part bytes')
          times.push(Math.round(performance.now() - start))
          fragments.push(bytes)
        }
        const payload = new Blob(fragments)
        const stream = payload.stream().pipeThrough(new DecompressionStream('gzip'))
        const raw = await new Response(stream).arrayBuffer()
        return { times, ms: Math.round(performance.now() - begin), encoded: payload.size,
          bytes: raw.byteLength, hash: await digest(raw) }
      }, path)
      assert.equal(result.hash, hash)
      assert.equal(result.bytes, 14264838)
      assert(result.ms > 90000, 'Network emulation was not applied')
      assert(Math.max(...result.times) < 40000)
      console.log(JSON.stringify({ platform: process.platform, browser: browser.version(), limit, ...result }))
      await denied(path + 0, false)
    }
  } finally {
    await browser.close()
  }
}
