// Keep public media out of Git. Original bytes must match the pinned
// Dataset inventory and approved rights ledger, including for local builds.
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { lstat, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import sharp from 'sharp'
import lock from './gallery-lock.json' with { type: 'json' }
import gallery from '../src/gallery.json' with { type: 'json' }

const base = new URL('../', import.meta.url)
const dir = new URL('public/gallery/', base)
const sibling = new URL('../MoDiff-client/public/', base)
const hub = 'https://huggingface.co/datasets/' + lock.dataset
const hash = (data) => createHash('sha256').update(data).digest('hex')
const verifySource = process.argv.includes('--verify-source')
const offline = process.env.HF_HUB_OFFLINE === '1'
assert(!(verifySource && offline), 'Source verification requires online access')

assert.equal(lock.dataset, 'sourav-das/modiff-template-gallery')
assert.match(lock.revision, /^[a-f0-9]{40}$/)
assert.equal(new Set(gallery.map((g) => g.id)).size, gallery.length)
assert.deepEqual(
  gallery.map((g) => g.id),
  lock.assets.map((a) => a.id),
)
for (const location of [new URL('public/', base), dir]) {
  await mkdir(location, { recursive: true })
  assert((await lstat(location)).isDirectory(), 'Expected a local directory')
}
// The bundler copies all public files. A removed sample must not linger
// across releases, and an unknown file is never ours to delete.
const expected = new Set([
  'credits.txt',
  ...gallery.flatMap((g) => [g.id + '.webp', g.id + '-preview.webp', g.id + '-thumb.webp']),
])
for (const entry of await readdir(dir, { withFileTypes: true })) {
  assert(
    entry.isFile() && expected.has(entry.name),
    'Unlisted gallery file. Move it out of public/gallery before building: ' + entry.name,
  )
}

async function available(file, asset) {
  try {
    const info = await lstat(file)
    if (!info.isFile() || info.size !== asset.size) return
    const data = await readFile(file)
    if (hash(data) === asset.sha256) return data
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
}

// The Hub redirects large files to its signed CDN. Never forward credentials
// or log those temporary URLs. Enforce the expected size while streaming.
async function download(asset) {
  const signal = AbortSignal.timeout(60000)
  let url = new URL(hub + '/resolve/' + lock.revision + '/' + asset.path)
  for (let hop = 0; hop < 5; hop++) {
    assert(url.protocol === 'https:' && !url.username && !url.password && !url.port)
    assert(
      url.hostname === 'huggingface.co' ||
        url.hostname.endsWith('.hf.co') ||
        url.hostname.endsWith('.huggingface.co'),
    )
    const res = await fetch(url, { signal, redirect: 'manual', credentials: 'omit' })
    if (res.status >= 300 && res.status < 400 && res.headers.has('location')) {
      await res.body?.cancel()
      url = new URL(res.headers.get('location'), url)
      continue
    }
    if (!res.ok) {
      await res.body?.cancel()
      throw Error('Dataset request failed with HTTP ' + res.status)
    }
    const chunks = []
    let length = 0
    for await (const chunk of res.body) {
      length += chunk.length
      assert(length <= asset.size, 'Unexpected media size')
      chunks.push(chunk)
    }
    const data = Buffer.concat(chunks)
    assert(length === asset.size && hash(data) === asset.sha256, 'Incorrect Dataset media hash')
    return data
  }
  throw Error('Too many Dataset redirects')
}

async function loadRemote(asset) {
  if (offline) throw Error('Offline and missing verified image ' + asset.path)
  for (let attempt = 1; ; attempt++) {
    try {
      return await download(asset)
    } catch (error) {
      if (attempt >= 3)
        throw Error('Cannot get ' + asset.path + ' from the pinned public Dataset', { cause: error })
      await delay(1000 * attempt)
    }
  }
}

// Release check, independent of the local copies used during development.
if (verifySource) {
  const inventory = JSON.parse(await loadRemote({ ...lock.inventory, path: '_modiff/template-assets.v1.json' }))
  const rights = JSON.parse(await loadRemote({ ...lock.rights, path: '_modiff/template-asset-rights.v1.json' }))
  assert.equal(inventory.assetSetId, lock.assetSetId)
  assert.equal(rights.assetSetId, lock.assetSetId)
  for (const asset of lock.assets) {
    const media = inventory.assets.find((entry) => entry.path === asset.path)
    const decision = rights.records.find((entry) => entry.path === asset.path)
    assert.equal(media.size, asset.size)
    assert.equal(media.sha256, 'sha256:bytes:' + asset.sha256)
    assert.equal(decision.sha256, media.sha256)
    for (const key of ['publishDecision', 'reviewedAt', 'assetLicense', 'requiredAttribution', 'modelTerms']) {
      assert.deepEqual(asset[key], decision[key], asset.id + ' mismatches the rights ledger for ' + key)
    }
  }
  console.log('Dataset inventory, file approvals and attribution match the lock.')
}

async function publish(file, bytes) {
  const temp = new URL('.' + randomUUID(), dir)
  try {
    await writeFile(temp, bytes, { flag: 'wx' })
    await rename(temp, file)
  } finally {
    await rm(temp, { force: true })
  }
}

async function prepare(g, asset) {
  assert.match(g.id, /^[a-z0-9-]+$/)
  assert.match(asset.path, /^template-gallery\/(?:showcases\/)?[a-z0-9._-]+\.webp$/)
  assert.match(asset.sha256, /^[a-f0-9]{64}$/)
  assert(asset.size > 0 && asset.size <= 8 * 1024 * 1024)
  assert.equal(asset.publishDecision, 'approved')
  assert(['Apache-2.0', 'CC-BY-4.0'].includes(asset.assetLicense))
  assert.equal(g.source, hub + '/blob/' + lock.revision + '/' + asset.path)
  assert.deepEqual(
    [g.src, g.preview, g.thumb],
    ['', '-preview', '-thumb'].map((s) => '/gallery/' + g.id + s + '.webp'),
  )
  const original = new URL(g.id + '.webp', dir)
  const existing = !verifySource && (await available(original, asset))
  const local = !existing && !verifySource && (await available(new URL(asset.path, sibling), asset))
  const data = existing || local || (await loadRemote(asset))
  const picture = sharp(data, { limitInputPixels: 16777216 })
  const { width, height, format } = await picture.metadata()
  assert.deepEqual([format, width, height], ['webp', g.width, g.height])
  if (!existing) await publish(original, data)
  for (const [suffix, edge, quality] of [
    ['-preview', 960, 84],
    ['-thumb', 160, 76],
  ]) {
    const resized = await picture
      .clone()
      .resize(edge, edge, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality })
      .toBuffer()
    await publish(new URL(g.id + suffix + '.webp', dir), resized)
  }
}

// Keep requests bounded even on a fresh build with no neighboring checkout.
for (let i = 0; i < gallery.length; i += 3) {
  await Promise.all(gallery.slice(i, i + 3).map((g, j) => prepare(g, lock.assets[i + j])))
}

const credits = [
  'MoDiff Gallery · AI-generated examples',
  hub + '/tree/' + lock.revision,
  'The original WebP files are unchanged. Previews and thumbnails are resized copies.',
  'Website prompts are short suggestions for new images. Downloaded PNGs are format conversions.',
  'The asset licenses apply to the example images. Model licenses are listed separately.',
  'Creative Commons Attribution 4.0 · https://creativecommons.org/licenses/by/4.0/',
]
for (const [index, item] of gallery.entries()) {
  const asset = lock.assets[index]
  credits.push(
    '',
    item.title + ' · ' + item.credit,
    item.source,
    ...asset.requiredAttribution,
    ...asset.modelTerms,
  )
}
const license = await readFile(new URL('node_modules/@huggingface/diffusers/LICENSE', base), 'utf8')
assert(license.includes('END OF TERMS AND CONDITIONS'))
credits.push('', license.split('APPENDIX:')[0].trimEnd(), '')
await publish(new URL('credits.txt', dir), credits.join('\n'))
console.log(
  'Verified ' + gallery.length + ' pinned gallery images and built web previews, thumbnails and attribution.',
)
