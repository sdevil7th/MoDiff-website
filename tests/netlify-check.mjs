// Run after building the invite edition. Optional --alias=https://<name>.netlify.app
// arguments add anonymous checks only. --auth reads the dedicated beta
// credential on stdin. Never use a Netlify account token or browser cookies.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { chromium } from 'playwright'
import { audit } from '../scripts/release.mjs'
import { pageHeaders, studioHeaders } from '../scripts/headers.ts'
import { browserOptions } from './browser-options.mjs'

const origin = 'https://modiff.sourav-das.in'
const args = process.argv.slice(2)
const full = args.includes('--all-files')
const aliases = new Set()
for (const arg of args) {
  if (arg === '--auth' || arg === '--all-files') continue
  assert(/^--alias=https:\/\/[a-z0-9][a-z0-9-]{0,62}\.netlify\.app$/.test(arg), 'Invalid Netlify check option')
  aliases.add(arg.slice(8))
}
const manifest = audit(process.env.MODIFF_UI_DIST || 'dist')
assert.equal(manifest.edition, 'invite')
const files = new Map(manifest.files.map((file) => ['/' + file.path, file]))
const sample = (pattern) => {
  const match = [...files.keys()].find((path) => pattern.test(path))
  assert(match, 'Representative release asset missing')
  return match
}
const pages = [...files.keys()].filter((path) => path.endsWith('/index.html'))
const assets = [
  '/studio/offline.js',
  '/studio/assets/index.js',
  '/studio/nodes.bin',
  '/studio/operations.bin',
  '/notices.txt',
  sample(/^\/assets\/index-.*\.js$/),
  sample(/^\/assets\/media\.worker-.*\.js$/),
  sample(/^\/assets\/.*\.wasm$/),
  sample(/^\/gallery\/.*\.webp$/),
]
const canonical = (path) => path.replace(/index\.html$/, '')
const missing = '/missing-beta-route'
const paths = [...pages.map(canonical), ...(full ? files.keys() : [...pages, ...assets]), missing]

function credentials() {
  assert(!process.stdin.isTTY, 'Use a pipe for the test session')
  try {
    const input = JSON.parse(readFileSync(0, 'utf8'))
    const { username, password } = input
    assert(input.origin === origin && username === 'modiff')
    assert(typeof password === 'string' && /^[A-Za-z0-9_-]{43}$/.test(password))
    const authorization = 'Basic ' + Buffer.from(username + ':' + password).toString('base64')
    return { headers: { authorization }, httpCredentials: { origin, username, password } }
  } catch {
    throw Error('Invalid test session')
  }
}

async function check(host, path, auth) {
  const label = host + path
  let url = new URL(label)
  for (let redirects = 0; redirects <= 2; redirects++) {
    assert(!auth || url.origin === origin)
    const response = await fetch(url, {
      headers: auth?.headers,
      redirect: 'manual',
      signal: AbortSignal.timeout(60000),
    })
    const { status, headers } = response
    if ([301, 302, 307, 308].includes(status)) {
      await response.body?.cancel()
      const target = URL.parse(headers.get('location') || '', url)
      assert(target && !target.username && !target.password, label + ' invalid redirect')
      assert(target.origin === url.origin || target.origin === origin, label + ' redirected outside the beta')
      assert(!target.search && !target.hash)
      assert(target.pathname === path || target.pathname === canonical(path), label + ' unexpected redirect')
      url = target
      continue
    }
    if (!auth) {
      assert.equal(status, 401, label + ' anonymous HTTP ' + status)
      if (url.origin === origin) assert.match(headers.get('www-authenticate'), /^Basic realm=/)
      assert.match(headers.get('cache-control'), /no-store/)
      const bytes = Buffer.from(await response.arrayBuffer())
      assert(
        bytes.length < 128000 && !/modiff-edition|\/studio\/offline\.js|\/assets\/index-/.test(bytes.toString()),
        label,
      )
      const digest = createHash('sha256').update(bytes).digest('hex')
      assert(!manifest.files.some((file) => file.sha256 === digest), label + ' exposed release content')
      return
    }
    const expected = files.get(path === missing ? '/404.html' : path.endsWith('/') ? path + 'index.html' : path)
    assert.equal(status, path === missing ? 404 : 200, label)
    assert.match(headers.get('cache-control'), /no-store/)
    assert.equal(headers.get('x-frame-options'), 'SAMEORIGIN')
    const policy = path.startsWith('/studio/') ? studioHeaders : pageHeaders
    for (const [name, value] of Object.entries(policy)) {
      const received = headers.get(name)
      // Netlify can combine the global and editor CSP. Both policies apply.
      const values = name === 'Content-Security-Policy' ? received?.split(/,\s*/) : [received]
      assert(values?.includes(value), label + ' missing or changed ' + name)
    }
    if (path.endsWith('.wasm')) assert(headers.get('content-type')?.startsWith('application/wasm'), label)
    const bytes = Buffer.from(await response.arrayBuffer())
    assert.equal(bytes.length, expected.bytes, label)
    assert.equal(createHash('sha256').update(bytes).digest('hex'), expected.sha256, label)
    return
  }
  throw Error('Too many redirects for ' + label)
}

// Exercise Chrome's own HTTP stack separately from the Node file audit.
// Use a plain text tab so the test can't prime Studio's model inventory or
// hide a premature runtime request by the app.
async function browserRuntime(context) {
  const path = sample(/^\/assets\/.*\.wasm$/)
  const page = await context.newPage()
  const response = await page.goto(origin + '/robots.txt', { timeout: 75000 })
  assert.equal(response.status(), 200)
  assert.equal(page.url(), origin + '/robots.txt')
  const result = await page.evaluate(async (path) => {
    const start = performance.now()
    const r = await fetch(path, {
      mode: 'same-origin',
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(90000),
    })
    if (r.status !== 200) throw Error('Runtime download failed')
    const bytes = await r.arrayBuffer()
    const digest = await crypto.subtle.digest('SHA-256', bytes)
    const entry = performance.getEntriesByName(r.url, 'resource').at(-1)
    return {
      bytes: bytes.byteLength,
      sha256: Array.from(new Uint8Array(digest), (x) => x.toString(16).padStart(2, '0')).join(''),
      protocol: entry?.nextHopProtocol,
      encoding: r.headers.get('content-encoding'),
      ms: Math.round(performance.now() - start),
    }
  }, path)
  assert.equal(result.bytes, files.get(path).bytes)
  assert.equal(result.sha256, files.get(path).sha256)
  return result
}

async function smoke(auth) {
  const browser = await chromium.launch(browserOptions())
  try {
    const options = {
      serviceWorkers: 'block',
      httpCredentials: auth.httpCredentials,
      viewport: { width: 1600, height: 1040 },
    }
    const context = await browser.newContext(options)
    let failed = false
    await context.route('**/*', (route) => {
      const req = route.request()
      const url = new URL(req.url())
      if (['blob:', 'data:'].includes(url.protocol)) return route.continue()
      if (url.origin === origin && req.method() === 'GET' && !/\.worker-|\.wasm$/.test(url.pathname))
        return route.continue()
      failed = true
      return route.abort()
    })
    const page = await context.newPage()
    page.on('pageerror', () => (failed = true))
    page.on('worker', () => (failed = true))
    page.setDefaultTimeout(45000)
    const response = await page.goto(origin + '/app/')
    assert.equal(response?.status(), 200)
    assert.equal(await page.locator('meta[name="modiff-edition"]').getAttribute('content'), 'invite')
    const editor = page.frameLocator('iframe')
    await editor.getByTestId('workflow-task-text_to_image').waitFor()
    await editor.getByText('Runs in browser', { exact: true }).click()
    await editor.getByTestId('workflow-task-depth_estimation').waitFor()
    const tasks = await editor
      .locator('[data-testid^="workflow-task-"]')
      .evaluateAll((els) => els.map((el) => el.dataset.testid.slice('workflow-task-'.length)).sort())
    assert.deepEqual(tasks, [
      'depth_estimation',
      'image_to_text',
      'text_to_audio',
      'text_to_image',
      'text_to_video',
    ])
    assert(!failed, 'Unexpected page error, request or worker before consent')
    await context.close()
    const runtime = await browserRuntime(await browser.newContext(options))
    return { browser: browser.version(), tasks, runtime }
  } finally {
    await browser.close()
  }
}

// Limit concurrent reads even for full-tree comparisons. Vary the order
// only through completion of the current group, never across auth phases.
async function verify(host, list, auth) {
  for (let index = 0; index < list.length; index += 4)
    await Promise.all(list.slice(index, index + 4).map((path) => check(host, path, auth)))
  return list.length
}

// Repeat anonymous checks after sign-in to catch shared-cache disclosure.
const auth = args.includes('--auth') ? credentials() : undefined
const report = { platform: process.platform, build: manifest.build, anonymous: {}, verified: 0 }
for (const host of [origin, ...aliases]) {
  report.anonymous[host] = await verify(host, paths)
}
if (auth) {
  report.verified = await verify(origin, full ? paths : [...pages.map(canonical), ...assets, missing], auth)
  try {
    report.studio = await smoke(auth)
  } catch {
    throw Error('Signed-in Chrome Studio smoke failed')
  }
  report.anonymousAfter = await verify(origin, paths)
}
console.log(JSON.stringify(report))
