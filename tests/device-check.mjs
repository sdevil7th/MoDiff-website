// No browser overrides and no model requests. Run deliberately on a representative machine.
import { chromium } from 'playwright'
import { hosted, privateBrowser, protect } from './private-origin.mjs'
import { preview } from 'vite'
import { mkdir, writeFile } from 'node:fs/promises'
import { browserOptions, buildId } from './browser-options.mjs'
import { dev, checkSocket } from './dev-server.mjs'
import assert from 'node:assert/strict'

const port = 4892
const base = dev?.origin || hosted || 'http://127.0.0.1:' + port
const output = (dev?.dir || 'output') + '/device-check'
const compute = process.argv.includes('--compute')
const options = browserOptions()
const results = {
  ...(dev ? { development: dev.origin, edition: dev.edition } : { build: buildId() }),
  platform: process.platform, compute, attempts: [], errors: [],
}
const server = !dev && !hosted && (await preview({ preview: { host: '127.0.0.1', port, strictPort: true } }))
let browser
try {
  browser = await chromium.launch(options)
  results.version = browser.version()
  const page = await (await browser.newContext({ ...privateBrowser, serviceWorkers: 'block' })).newPage()
  const finish = await protect(page.context(), 'device')
  if (dev) checkSocket(page, results.errors)
  page.on('pageerror', (e) => results.errors.push(e.message.slice(0, 160)))
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (url.origin === base || url.protocol === 'data:') return route.fallback()
    results.errors.push('Unexpected request to ' + url.hostname)
    return route.abort()
  })
  await page.goto(base + '/models/')
  const state = page.locator('.local-checks [role="status"]')
  const check = page.getByRole('button', { name: 'Check device', exact: true })
  const status = async () => {
    await page.waitForFunction(
      () => document.querySelector('.local-checks [role=status] + button:enabled'),
      null,
      {
        timeout: 22000,
      },
    )
    return { label: await state.locator('b').textContent(), detail: await state.locator('small').textContent() }
  }
  results.initial = await status()
  results.cpuTools = await page
    .locator('.model-card')
    .filter({ has: page.getByText('CPU', { exact: true }) })
    .count()
  assert.equal(results.cpuTools, 7)
  if (compute) {
    assert.equal(results.initial.label, 'WebGPU available', results.initial.detail)
    for (let i = 0; i < 3; i++) {
      const [worker] = await Promise.all([page.waitForEvent('worker', { timeout: 15000 }), check.click()])
      assert.match(worker.url(), dev ? /\/generation\/probe\.worker\.ts\?/ : /\/probe\.worker-/)
      const result = await status()
      results.attempts.push(result)
      assert.equal(result.label, 'GPU check passed', result.detail)
    }
  }
  assert.deepEqual(results.errors, [])
  await finish?.()
} catch (e) {
  results.failure = e.message.split('\n')[0].slice(0, 240)
  throw e
} finally {
  await browser?.close()
  if (server) await server.close()
  await mkdir(output, { recursive: true })
  const name = options.channel.replace(/[^a-z0-9-]/gi, '') + (compute ? '-compute' : '')
  await writeFile(output + '/' + name + '.json', JSON.stringify(results, null, 2))
  console.log(results)
}
