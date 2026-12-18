// Check the actual standalone module against every reviewed asset and alias.
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { digest, policyFailures } from './private-origin.mjs'
import { bundle } from '../scripts/site-worker.mjs'
import { audit } from '../scripts/release.mjs'

const [, , entry, receipt] = process.argv
assert(process.argv.length === 2 || process.argv.length === 4, 'Supply both the Worker and its manifest')
const manifest = receipt ? JSON.parse(readFileSync(receipt, 'utf8')) : audit()
async function loadModule() {
  if (entry) return import(pathToFileURL(entry))
  const wrongEdition = manifest.edition === 'invite' ? 'owner' : 'invite'
  assert.throws(() => bundle('dist', manifest, wrongEdition), /Wrong release edition/)
  assert.throws(() => bundle('dist', manifest), /Specify invite or owner/)
  const code = bundle('dist', manifest, manifest.edition)
  const dir = mkdtempSync(join(tmpdir(), 'modiff-site-'))
  const path = join(dir, 'origin.mjs')
  writeFileSync(path, code, { flag: 'wx' })
  try {
    return await import(pathToFileURL(path))
  } finally {
    unlinkSync(path)
    rmdirSync(dir)
  }
}
const { default: worker } = await loadModule()
const get = (path, method = 'GET') => worker.fetch(new Request('https://localhost' + path, { method }))
async function check(path, status, file, method = 'GET') {
  const response = await get(path, method)
  assert.equal(response.status, status, path)
  assert.deepEqual(policyFailures(path === '/studio' ? '/studio/' : path, response.headers), [])
  assert.equal(response.headers.get('x-frame-options'), 'SAMEORIGIN')
  assert.match(response.headers.get('cache-control'), /no-store/)
  assert.equal(response.headers.get('set-cookie'), null)
  if (method !== 'GET') return assert.equal(response.body, null)
  if (file.path.endsWith('.js')) assert.equal(response.headers.get('content-type'), 'text/javascript')
  if (file.path.endsWith('.wasm')) assert.equal(response.headers.get('content-type'), 'application/wasm')
  assert.equal(digest(Buffer.from(await response.arrayBuffer())), file.sha256, path)
}
for (const file of manifest.files) {
  await check('/' + file.path, 200, file)
  await check('/' + file.path, 200, file, 'HEAD')
  if (file.path.endsWith('index.html')) {
    const path = '/' + file.path.slice(0, -10)
    await check(path + '?v=test', 200, file)
    if (path !== '/') await check(path.slice(0, -1), 200, file)
  }
}
const missing = manifest.files.find((file) => file.path === '404.html')
await check('/404', 200, missing)
for (const path of ['/.openai/hosting.json', '/server/index.js', '/missing', '/studio/missing', '/_headers/']) {
  await check(path, 404, missing)
}
for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) await check('/', 405, null, method)
console.log(
  'Worker verified',
  manifest.files.length,
  'GET and HEAD responses, aliases, 404 and 405',
  manifest.build,
)
