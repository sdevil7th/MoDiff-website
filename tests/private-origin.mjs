// The private runner supplies one origin and an existing service credential through a pipe.
// Never share this credential with the app, a redirect, a model host or a desktop server.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { buildId } from './browser-options.mjs'
import { pageHeaders, studioHeaders } from '../scripts/headers.ts'
import { testerName } from '../scripts/netlify-gate.mjs'
import { checkRobots, isSpaceAsset } from './space-delivery.mjs'

export function policyFailures(path, headers) {
  const expected = path.startsWith('/studio/') ? studioHeaders : pageHeaders
  return Object.keys(expected).filter((name) => headers.get(name) !== expected[name])
}

const netlify = 'https://modiff.sourav-das.in'
export function betaCredentials(input) {
  const { origin, username, password } = input
  assert(Object.keys(input).sort().join(',') === 'origin,password,username' && origin === netlify)
  assert(typeof username === 'string' && (username === 'modiff' || testerName.test(username)))
  assert(typeof password === 'string' && password.length === 43)
  const bytes = Buffer.from(password, 'base64url')
  assert(bytes.length === 32 && bytes.toString('base64url') === password)
  return {
    origin,
    httpCredentials: { origin, username, password },
    headers: { Authorization: 'Basic ' + Buffer.from(username + ':' + password).toString('base64') },
  }
}

function session() {
  try {
    assert(!process.stdin.isTTY)
    const input = JSON.parse(readFileSync(0, 'utf8'))
    const { origin, token } = input
    const fields = Object.keys(input).sort().join(',')
    if (origin === netlify) return betaCredentials(input)
    assert(fields === 'origin,token' && typeof origin === 'string' && new URL(origin).origin === origin)
    assert(/^https:\/\/[a-z0-9.-]+\.chatgpt\.site$/.test(origin))
    assert(typeof token === 'string' && token.length > 20 && /^[!-~]+$/.test(token))
    return { origin, headers: { 'OAI-Sites-Authorization': 'Bearer ' + token } }
  } catch {
    // JSON and URL parse errors can contain part of the supplied credential.
    throw Error('Invalid private test session')
  }
}
// Public checks may never accept a session, follow a caller-supplied origin or
// put an authorization header on a browser or Hub request.
const targets = {
  netlify: 'https://modiff.sourav-das.in',
  space: 'https://sourav-das-modiff.static.hf.space',
  'local-netlify': 'http://127.0.0.1:4962',
  'local-space': 'http://127.0.0.1:4963',
}
const selected = process.argv.filter((arg) => arg.startsWith('--public='))
export const publicTarget = selected[0]?.slice(9)
if (selected.length) {
  assert(selected.length === 1 && Object.hasOwn(targets, publicTarget))
  assert(!process.argv.includes('--private') && !process.argv.some((arg) => arg.startsWith('--dev=')))
}
const config = publicTarget ? { origin: targets[publicTarget] } : process.argv.includes('--private') ? session() : {}
export const hosted = config.origin
const assets = publicTarget === 'space'
  ? new Set(JSON.parse(readFileSync('output/production/release.json', 'utf8')).spaceFiles.map((file) => '/' + file.path))
  : null
export const spaceDelivery = (request) => isSpaceAsset(request, assets)
// Start a clean browser context and let Chromium handle the origin-scoped
// challenge. The application has no access to the credentials.
export const privateBrowser = config.httpCredentials ? { httpCredentials: config.httpCredentials } : {}
const approved = (url) => url && url.origin === hosted && !url.username && !url.password
export const digest = (bytes) => createHash('sha256').update(bytes).digest('hex')

// Cloudflare adds a per-request JavaScript challenge to HTML. Accept only that
// single insertion before </body>, and compare every remaining byte locally.
export function applicationBody(bytes) {
  const html = bytes.toString('utf8')
  const match = html.match(
    /<script>\(function\(\)\{function c\(\)\{(?:(?!<\/script>)[\s\S])*?window\.__CF\$cv\$params=(?:(?!<\/script>)[\s\S])*?<\/script>(?=<\/body>)/,
  )
  if (!match || !match[0].includes('/cdn-cgi/challenge-platform/') || match[0].length > 2000) return bytes
  return Buffer.from(html.replace(match[0], ''))
}

export const blockedInline = (message) =>
  hosted && /Executing inline script violates the following Content Security Policy directive/.test(message)

export async function privateGet(path, auth = true) {
  const url = URL.parse(path, hosted)
  assert(approved(url), 'Unexpected private test URL')
  return fetch(url, {
    redirect: 'manual',
    headers: auth ? config.headers : {},
    signal: AbortSignal.timeout(75000),
  })
}

export function mediaRunMode(name) {
  if (name === 'media-ace-repair') return 'repair'
  if (name === 'media-wan-fast-cached') return 'cached'
  return name.match(/^media-(?:wan|ace|qwen|multi)-(cold|resume|cached|new-cached|blocked|shared|upgrade)$/)?.[1]
}

export async function protect(context, name) {
  if (!hosted) return
  const errors = [],
    measurements = []
  let requests = 0,
    downloaded = 0
  const report = { build: buildId(), origin: hosted, name, platform: process.platform, errors }
  if (publicTarget) {
    context.on('request', (req) => {
      if (req.headers().authorization || req.headers()['oai-sites-authorization'])
        errors.push('A public run tried to send credentials')
    })
    context.on('response', (response) => {
      if (URL.parse(response.url())?.origin === hosted &&
          (response.status() === 401 || response.headers()['www-authenticate']))
        errors.push('Unexpected website authentication challenge')
    })
  }
  context.on('console', (message) => {
    if (blockedInline(message.text())) report.blockedInline = (report.blockedInline ?? 0) + 1
  })
  const output = 'output/private'
  await mkdir(output, { recursive: true })
  const save = () =>
    writeFile(output + '/' + name + '.json', JSON.stringify({ ...report, requests, downloaded }, null, 2))
  const measure = async (request) => {
    const response = await request.response()
    if (request.method() !== 'GET' || ![200, 206].includes(response?.status())) return
    const size = await request.sizes()
    if (size.responseBodySize > 0) downloaded += size.responseBodySize
  }
  context.on('requestfinished', (request) => {
    if (spaceDelivery(request)) return
    const url = new URL(request.url())
    if (url.hostname === 'huggingface.co' || url.hostname.endsWith('.hf.co')) {
      requests++
      measurements.push(
        measure(request).catch(() => {
          report.unmeasured = (report.unmeasured || 0) + 1
        }),
      )
    }
  })
  await context.route(hosted + '/**', async (route) => {
    const req = route.request()
    const url = URL.parse(req.url())
    if (!approved(url) || req.method() !== 'GET') {
      errors.push('Unexpected request')
      return route.abort()
    }
    if (publicTarget || hosted === netlify) return route.continue()
    try {
      const response = await route.fetch({ headers: config.headers, maxRedirects: 0, timeout: 75000 })
      await route.fulfill({ response })
      await response.dispose()
    } catch {
      if (context.pages().length) errors.push('Request interrupted ' + url.pathname)
      await route.abort().catch(() => {})
    }
  })
  const inspect = async () => {
    const page = await context.newPage()
    try {
      const r = await page.goto(hosted + '/robots.txt', { timeout: 75000 })
      assert.equal(r?.status(), 200)
      assert.equal(page.url(), hosted + '/robots.txt')
      checkRobots(hosted, await r.body(), await readFile('dist/robots.txt'))
      return await page.evaluate(async () => ({
        secure: isSecureContext,
        caches: await caches.keys(),
        databases: (await indexedDB.databases()).map((d) => d.name),
        storage: Object.keys(localStorage).length,
      }))
    } finally {
      await page.close()
    }
  }
  report.before = await inspect()
  assert(report.before.secure)
  const mediaMode = mediaRunMode(name)
  const continuing = name === 'choose-generate-resume' || (mediaMode && !['cold', 'blocked'].includes(mediaMode))
  if (
    !continuing &&
    name !== 'vision-cached' &&
    !/^choose-(?:generate|depth|caption)-(?:new-)?cached$/.test(name)
  ) {
    assert.deepEqual(report.before.caches, [])
    assert.deepEqual(report.before.databases, [])
    assert.equal(report.before.storage, 0)
  }
  await save()
  return async () => {
    report.after = await inspect()
    await Promise.all(measurements)
    await save()
    if (continuing) {
      // GPU workers can check remote headers. media-live accounts for body
      // bytes separately and requires cached runs to reuse existing weights.
      assert(!report.unmeasured)
    } else if (
      mediaMode === 'cold' ||
      [
        'generation',
        'upscale',
        'tools',
        'vision',
        'cancel',
        'choose-generate',
        'choose-depth',
        'choose-stop',
        'choose-caption',
        'choose-caption-stop',
        'studio-shared',
      ].includes(name)
    ) {
      assert(requests > 0 && downloaded > 0, 'No successful model downloads measured')
    } else if (!/^choose-generate-(?:new-)?cached$/.test(name)) assert.equal(requests, 0)
    assert.deepEqual(errors, [])
  }
}
