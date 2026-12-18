import test from 'node:test'
import assert from 'node:assert/strict'
import { applicationBody, digest, policyFailures } from './private-origin.mjs'
import { pageHeaders, staticHeaders, studioHeaders } from '../scripts/headers.ts'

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
