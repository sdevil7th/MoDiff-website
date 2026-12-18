// The directory served by the CDN contains no application bytes. If the
// function is missing or misconfigured, visitors can only reach the fallback.
import assert from 'node:assert/strict'
import { lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { bundle } from './site-worker.mjs'
import { audit } from './release.mjs'

const [, , mode, receipt, ...extra] = process.argv
assert(!extra.length && (mode === '--release' || (mode === '--probe' && !receipt)))
const base = 'output/netlify'
const expected = {
  public: ['404.html'],
  functions: ['beta.mjs'],
  lib: ['gate.mjs', 'content.mjs'],
}
for (const dir of ['output', base, ...Object.keys(expected).map((sub) => join(base, sub))]) {
  if (!lstatSync(dir, { throwIfNoEntry: false })) mkdirSync(dir)
  assert(lstatSync(dir).isDirectory(), 'Unexpected build path')
}
for (const [dir, files] of Object.entries(expected)) {
  for (const file of readdirSync(join(base, dir))) {
    const info = lstatSync(join(base, dir, file))
    assert(files.includes(file) && info.isFile() && info.nlink === 1, 'Unexpected file in beta package')
  }
}
let content
if (mode === '--probe') {
  content = `export default { fetch: () => new Response('Private access confirmed') }`
} else {
  const manifest = receipt ? JSON.parse(readFileSync(receipt, 'utf8')) : audit()
  content = bundle('dist', manifest, 'invite')
  console.log('Bundled invite', manifest.build, manifest.files.length)
}
writeFileSync(join(base, 'public/404.html'), 'Unavailable')
writeFileSync(join(base, 'lib/content.mjs'), content)
writeFileSync(join(base, 'lib/gate.mjs'), readFileSync(new URL('netlify-gate.mjs', import.meta.url)))
writeFileSync(
  join(base, 'functions/beta.mjs'),
  `import { getStore } from '@netlify/blobs'
import { respond, testerStore } from '../lib/gate.mjs'
import app from '../lib/content.mjs'
export const config = { path: '/*', preferStatic: false }
const readTester = (key) => getStore({name: testerStore, consistency: 'strong'}).get(key, {type: 'json'})
export default async (request) => respond(request, process.env.MODIFF_ACCESS_SHA256, app, readTester)
`,
)
console.log('Prepared private function', mode, 'with a plain unavailable page as the only public file')
