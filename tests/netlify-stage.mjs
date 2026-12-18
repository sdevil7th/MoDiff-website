// Stage only authenticated, hash-checked files in a fresh, disposable Linux
// runner. A clean source build can have different optional poster assets.
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { audit } from '../scripts/release.mjs'
import { testerName } from '../scripts/netlify-gate.mjs'
import { digest, hosted, privateBrowser, privateGet } from './private-origin.mjs'
import sharp from 'sharp'

assert.equal(hosted, 'https://modiff.sourav-das.in')
assert(testerName.test(privateBrowser.httpCredentials.username))
const encoded = process.env.MODIFF_RELEASE_MANIFEST
assert(encoded?.length < 60000 && /^[a-zA-Z0-9_-]+$/.test(encoded))
const manifest = JSON.parse(gunzipSync(Buffer.from(encoded, 'base64url'), { maxOutputLength: 250000 }))
assert.equal(manifest.edition, 'invite')
assert(manifest.files.length > 0 && manifest.files.length < 600)
let budget = 64 * 1024 ** 2
const known = new Set()
for (const { path, bytes, sha256 } of manifest.files) {
  assert(/^[\w./-]{1,200}$/.test(path) && path.split('/').every(p => p && !p.startsWith('.')))
  assert(!known.has(path))
  known.add(path)
  assert(/^[0-9a-f]{64}$/.test(sha256))
  assert(Number.isSafeInteger(bytes) && bytes >= 0 && bytes <= 16 * 1024 ** 2)
  budget -= bytes
  assert(budget >= 0)
}
await mkdir('dist')
async function download({ path, bytes, sha256 }) {
  const response = await privateGet('/' + path)
  assert.equal(response.status, 200, path)
  const content = Buffer.alloc(bytes)
  let cursor = 0
  for await (const chunk of response.body) {
    assert(cursor + chunk.length <= bytes)
    content.set(chunk, cursor)
    cursor += chunk.length
  }
  assert.equal(cursor, bytes)
  assert.equal(digest(content), sha256, path)
  await mkdir(dirname('dist/' + path), { recursive: true })
  await writeFile('dist/' + path, content, { flag: 'wx' })
}
for (let i = 0; i < manifest.files.length; i += 5)
  await Promise.all(manifest.files.slice(i, i + 5).map(download))
assert.deepEqual(audit(), manifest)
await mkdir('output/upscale', { recursive: true })
await sharp('dist/gallery/pine-lake.webp').resize(256, 256).png().toFile('output/upscale/input.png')
console.log('Verified exact protected release', manifest.build, manifest.files.length, 'files')
