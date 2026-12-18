/** Materialize independent direct URLs from one shell and check the release payload. */
import fs from 'node:fs'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import gallery from '../src/gallery.json' with { type: 'json' }
import { paths } from '../src/core.ts'
import { createHash } from 'node:crypto'
import manifest from './gallery-lock.json' with { type: 'json' }
import packages from '../package-lock.json' with { type: 'json' }
import { licenseNotices } from './notices.mjs'
import { edition, invite } from './edition.mjs'
import { pageMeta, staticHeaders } from './headers.ts'

const root = 'dist'
const site = 'https://modiff.sourav-das.in'
const read = (path) => fs.readFileSync(path, 'utf8')
const withPolicy = (html) => (html.includes(pageMeta) ? html : html.replace('<head>', '<head>' + pageMeta))
const shell = withPolicy(read(join(root, 'index.html')))
for (const html of [shell, read(join(root, 'studio/index.html'))])
  assert(html.includes('<meta name="modiff-edition" content="' + edition + '"'), 'Mixed Studio and site editions')
const missing = join(root, '404.html')
fs.writeFileSync(missing, withPolicy(read(missing)))
assert(shell.includes('<meta name="modiff-version" content="' + packages.version + '"'))
fs.writeFileSync(join(root, '_headers'), staticHeaders())
assert(shell.includes('href="' + site + '/"'))
assert(!shell.includes('runtime.worker') && !shell.includes('src="/studio/'))
const titles = {
  library: 'Library',
  models: 'Models',
  playground: 'Playground',
  studio: 'Studio',
  examples: 'Examples',
  install: 'Get started',
}
for (const [key, route] of [...Object.entries(paths), ['studio', '/']]) {
  const entry = shell
    .replace('href="' + site + '/"', 'href="' + site + paths[key] + '"')
    .replace('MoDiff — Browser Playground', 'MoDiff — ' + titles[key])
  fs.mkdirSync(join(root, route), { recursive: true })
  fs.writeFileSync(join(root, route, 'index.html'), entry)
}
fs.writeFileSync(join(root, 'notices.txt'), licenseNotices(invite))
for (const item of gallery) {
  const lock = manifest.assets.find((a) => a.id === item.id)
  assert.equal(
    createHash('sha256')
      .update(fs.readFileSync(join(root, item.src)))
      .digest('hex'),
    lock.sha256,
  )
  for (const file of [item.preview, item.thumb]) assert(fs.statSync(join(root, file)).size > 0)
}
for (const file of [
  'studio/index.html',
  'studio/THIRD_PARTY_NOTICES.md',
  'studio/THIRD_PARTY_LICENSES.txt',
  'studio/offline.js',
  'modiff.svg',
  'gallery/credits.txt',
  '404.html',
]) {
  assert(fs.statSync(join(root, file)).size > 0)
}
assert(fs.readdirSync('dist/assets').some((path) => /^runtime\.worker-.*\.js$/.test(path)))
const assets = fs.readdirSync('dist/assets')
assert(
  assets.some((file) => /^assist\.worker-.*\.js$/.test(file)),
  'Missing Transformers worker',
)
const binaries = assets.filter((file) => file.endsWith('.wasm'))
assert.equal(binaries.length, 1, 'Expected just the reviewed ONNX Runtime WASM asset')
assert.equal(
  createHash('sha256')
    .update(fs.readFileSync(join('dist/assets', binaries[0])))
    .digest('hex'),
  '06ba057753da3847e4c24f02d91ab133455b0817c69a44993a9a53a2146df9e3',
)
assert(!shell.includes('assist.worker') && !shell.includes('.wasm'))
for (const file of fs.readdirSync(root, { recursive: true, withFileTypes: true })) {
  assert(!file.isSymbolicLink())
  if (!file.isFile()) continue
  assert(!/(?:\.safetensors|\.pt|\.ckpt|\.gguf|\.map|\.env|\.onnx|config\.ini|\.log)$/i.test(file.name))
  assert(
    fs.statSync(join(file.parentPath, file.name)).size < 20 * 1024 * 1024,
    'Unexpected large file in static build',
  )
}
console.log('Verified static page routes, offline editor, generation worker, gallery bytes and notices.')
