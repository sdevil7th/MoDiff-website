import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { applicationBody, digest, mediaRunMode, policyFailures } from './private-origin.mjs'
import { pageHeaders, staticHeaders, studioHeaders } from '../scripts/headers.ts'

test('only the explicit video preview restart can use an existing preview profile', () => {
  assert.equal(mediaRunMode('media-wan-fast-cached'), 'cached')
  assert.equal(mediaRunMode('media-wan-cached'), 'cached')
  assert.equal(mediaRunMode('media-wan-cold'), 'cold')
  assert.equal(mediaRunMode('media-wan-blocked'), 'blocked')
  for (const name of ['media-ace-fast-cached', 'media-wan-fast', 'media-wan-fast-cached-extra'])
    assert.equal(mediaRunMode(name), undefined)
})

// Exercise the real --private pipe in isolation. Deny all network access and
// never echo subprocess output, even if the credential parser regresses.
const origin = 'https://modiff.sourav-das.in'
const password = randomBytes(32).toString('base64url')
const basic = { origin, username: 'modiff', password }
const legacy = { origin: 'https://example.chatgpt.site', token: randomBytes(32).toString('hex') }
test('public runners cannot consume credentials or accept arbitrary origins', (t) => {
  // Run before packaging in CI. Never rely on a previous release in the working tree.
  const cwd = mkdtempSync(join(tmpdir(), 'modiff-space-origin-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const manifest = join(cwd, 'output', 'production', 'release.json')
  const runner = new URL('./private-origin.mjs', import.meta.url).href
  const invoke = (...args) => spawnSync(process.execPath, [
    '--input-type=module', '-e', `
      import assert from 'node:assert/strict'
      const { hosted, privateBrowser, privateGet, spaceDelivery } = await import(${JSON.stringify(runner)})
      assert.equal(hosted, 'https://sourav-das-modiff.static.hf.space')
      assert.deepEqual(privateBrowser, {})
      const request = (url, parent) => ({ url: () => url, method: () => 'GET', redirectedFrom: () => parent })
      const cdn = 'https://us.aws.cdn.hf.co/objects/example'
      assert(spaceDelivery(request(cdn, request(hosted + '/studio/fixture.bin'))))
      assert(!spaceDelivery(request(cdn, request(hosted + '/studio/unknown.bin'))))
      globalThis.fetch = async (url, options) => {
        assert.equal(url.origin, hosted)
        assert.deepEqual([...new Headers(options.headers).keys()], [])
        return new Response()
      }
      await privateGet('/app/')
    `, '--', ...args,
  ], { cwd, input: JSON.stringify(basic), windowsHide: true })
  assert.notEqual(invoke('--public=space').status, 0, 'A missing Space manifest must fail closed')
  mkdirSync(join(cwd, 'output', 'production'), { recursive: true })
  writeFileSync(manifest, JSON.stringify({ spaceFiles: [{ path: 'studio/fixture.bin' }] }))
  assert.equal(invoke('--public=space').status, 0)
  for (const arg of ['--private', '--dev=invite', '--public=space', '--public=other'])
    assert.notEqual(invoke('--public=space', arg).status, 0)
  assert.notEqual(invoke('--public=__proto__').status, 0)
})
function invoke(input, program = '') {
  const child = spawnSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `
      import assert from 'node:assert/strict'
      globalThis.fetch = () => { throw Error('No network') }
      const { hosted, privateGet, privateBrowser } = await import('./tests/private-origin.mjs')
      ${program}`,
      '--',
      '--private',
    ],
    { input: typeof input === 'string' ? input : JSON.stringify(input), encoding: 'utf8', windowsHide: true },
  )
  const output = child.stdout + child.stderr
  for (const value of [password, legacy.token, Buffer.from('modiff:' + password).toString('base64')])
    assert(!output.includes(value), 'Leaked private input')
  return { status: child.status, rejected: output.includes('Invalid private test session') }
}

test('private runner scopes Basic auth to the exact beta origin and sends nothing on anonymous checks', () => {
  const result = invoke(
    basic,
    `
    assert.equal(hosted, 'https://modiff.sourav-das.in')
    assert.equal(privateBrowser.httpCredentials.origin, hosted)
    assert.equal(privateBrowser.httpCredentials.username, 'modiff')
    let calls = 0
    globalThis.fetch = async (url, options) => {
      assert.equal(url.origin, hosted)
      assert.equal(options.redirect, 'manual')
      const headers = new Headers(options.headers)
      if (calls++ === 0) {
        assert.deepEqual([...headers.keys()], ['authorization'])
        assert.match(headers.get('authorization'), /^Basic [A-Za-z0-9+/]+=*$/)
        assert.match(Buffer.from(headers.get('authorization').slice(6), 'base64').toString(), /^modiff:[\\w-]{43}$/)
      } else assert.deepEqual([...headers.keys()], [])
      return new Response(null, { status: 302, headers: { location: 'https://example.invalid' } })
    }
    assert.equal((await privateGet('/app/')).status, 302)
    await privateGet('/app/', false)
    await assert.rejects(privateGet('https://huggingface.co/'))
    await assert.rejects(privateGet('//modiff.sourav-das.in.example.org/'))
    assert.equal(calls, 2)
  `,
  )
  assert.equal(result.status, 0)
})

test('private runner accepts a scoped tester, never an arbitrary username', () => {
  const tester = { ...basic, username: 'tester-1234abcd' }
  assert.equal(invoke(tester, "assert.equal(privateBrowser.httpCredentials.username, 'tester-1234abcd')").status, 0)
  for (const username of ['tester-abc', 'tester-ABCDEFGHI', 'tester-1234abcd:', 'tester-../../secret'])
    assert.equal(invoke({ ...tester, username }).rejected, true)
})

test('private runner retains the legacy origin-specific service header', () => {
  const result = invoke(
    legacy,
    `
    assert.deepEqual(privateBrowser, {})
    globalThis.fetch = async (_, { headers }) => {
      assert.deepEqual([...new Headers(headers).keys()], ['oai-sites-authorization'])
      return new Response()
    }
    await privateGet('/studio/')
  `,
  )
  assert.equal(result.status, 0)
})

test('private runner rejects mixed profiles, bad credentials and malformed input without logging them', () => {
  for (const input of [
    { ...basic, origin: origin + '.example.org' },
    { ...basic, origin: legacy.origin },
    { ...basic, origin: 'https://example.netlify.app' },
    { ...basic, username: 'guest' },
    { ...basic, password: password.slice(1) },
    { ...basic, token: legacy.token },
    { ...legacy, origin },
    JSON.stringify(basic).slice(0, -1),
  ])
    assert.deepEqual(invoke(input), { status: 1, rejected: true })
})

test('preflight checks the actual HTTP headers, including the embedded editor and 404', () => {
  for (const path of ['/', '/missing-beta-route', '/assets/main.js']) {
    assert.deepEqual(policyFailures(path, new Headers(pageHeaders)), [])
  }
  assert.deepEqual(policyFailures('/studio/', new Headers(studioHeaders)), [])
  assert.deepEqual(policyFailures('/studio/', new Headers(pageHeaders)), ['Content-Security-Policy'])
  const response = new Response(staticHeaders())
  assert.deepEqual(policyFailures('/_headers', response.headers), Object.keys(pageHeaders))
  const weak = new Headers(pageHeaders)
  weak.set('Content-Security-Policy', weak.get('Content-Security-Policy').replace("; frame-ancestors 'self'", ''))
  assert.deepEqual(policyFailures('/', weak), ['Content-Security-Policy'])
})

const page = '<html><body><div id="root"></div></body></html>'
const challenge =
  '<script>(function(){function c(){window.__CF$cv$params={};const u="/cdn-cgi/challenge-platform/test"}})()</script>'
const content = (value) => applicationBody(Buffer.from(value)).toString()

test('hosted comparison retains the application and accounts for a single trailing provider challenge', () => {
  const served = page.replace('</body>', challenge + '</body>')
  assert.notEqual(digest(served), digest(page))
  assert.equal(content(served), page)
  assert.notEqual(content(served.replace('root', 'another')), page)
  assert.notEqual(content(page.replace('</body>', challenge + challenge + '</body>')), page)
})

test('hosted comparison reports unrelated HTML, scripts and redirects as changed', () => {
  for (const addition of [
    '<script>alert(1)</script>',
    challenge.replace('/cdn-cgi/', '/other/'),
    challenge.replace('__CF$cv$params', 'other'),
    '<meta http-equiv="refresh" content="0">',
  ]) {
    const html = page.replace('</body>', addition + '</body>')
    assert.equal(content(html), html)
  }
  assert.notEqual(content(challenge + page), page)
  assert.equal(content(page), page)
})
