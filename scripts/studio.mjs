import { normalizeSnapshot } from './studio/normalize.mjs'
import { buildClient } from './studio/client-build.mjs'
import { edition } from './edition.mjs'
// Repackage the pinned MoDiff client with relocated assets and an offline adapter.
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync, readdirSync, existsSync, lstatSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { brotliDecompressSync, gzipSync } from 'node:zlib'
import { createHash } from 'node:crypto'
import { preparePosters } from './studio/posters.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const revision = 'e24fabb9abdc4d865858c9772d10907180585821'
const tree = '4ab3ec5a3b274d5b3fd2ba550d3639eeed5d87ee'
const out = resolve(root, 'public/studio')
const assets = resolve(root, 'scripts/studio')
const gitInput = (cwd, input, ...args) =>
  execFileSync('git', args, {
    cwd,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_NO_REPLACE_OBJECTS: '1' },
    maxBuffer: 20 * 1024 * 1024,
    windowsHide: true,
    input,
  })
const git = (cwd, ...args) => gitInput(cwd, undefined, ...args)
const hasRevision = (dir) => {
  if (!existsSync(dir)) return false
  try {
    return (
      git(dir, 'rev-parse', '--verify', revision + ':web')
        .toString()
        .trim() === tree
    )
  } catch {
    return false
  }
}

let repo = resolve(root, '../MoDiff')
if (!hasRevision(repo)) {
  repo = resolve(root, '.studio-build/packaging.git')
  if (!hasRevision(repo)) {
    if (process.env.HF_HUB_OFFLINE === '1')
      throw new Error(
        'MoDiff is missing. Supply the paired repository or cache the approved release before building offline.',
      )
    mkdirSync(repo, { recursive: true })
    git(root, 'init', '--bare', repo)
    git(
      repo,
      '-c',
      'credential.helper=',
      'fetch',
      '--no-tags',
      '--depth=1',
      'https://github.com/sdevil7th/MoDiff.git',
      revision,
    )
    if (!hasRevision(repo)) throw new Error('MoDiff release tree did not match the pinned version.')
  }
}

function ensureDirectory(dir) {
  mkdirSync(dir, { recursive: true })
  if (lstatSync(dir).isSymbolicLink()) throw new Error('Refusing a linked output directory.')
}
ensureDirectory(resolve(root, 'public'))
ensureDirectory(out)
ensureDirectory(resolve(out, 'assets'))
ensureDirectory(resolve(out, 'licenses'))

ensureDirectory(resolve(out, 'posters'))
const generated = new Set()
function write(name, data) {
  generated.add(name)
  const path = resolve(out, name)
  if (existsSync(path) && (!lstatSync(path).isFile() || lstatSync(path).nlink !== 1))
    throw new Error('Unexpected output file')
  if (!existsSync(path) || !readFileSync(path).equals(Buffer.from(data))) writeFileSync(path, data)
}

// Read git objects, never local custom fields, credentials or modified files.
const files = git(repo, 'ls-tree', '-r', '--name-only', revision, 'LICENSE', 'licenses', 'THIRD_PARTY_NOTICES.md')
  .toString()
  .trim()
  .split('\n')
const editor = buildClient()
if (!editor.has('web/index.html') || !editor.has('web/assets/index.js')) throw Error('Incomplete MoDiff client')
const content = gitInput(repo, files.map((name) => revision + ':' + name + '\n').join(''), 'cat-file', '--batch')
let offset = 0
for (const name of [...files, ...editor.keys()]) {
  if (!/^(?:web\/(?:assets\/)?|licenses\/)?[\w.-]+$/u.test(name) || name.includes('..'))
    throw new Error('Unexpected UI file ' + name)
  let bytes = editor.get(name)
  if (!bytes) {
    const end = content.indexOf(10, offset)
    const header = /^[0-9a-f]{40} blob (\d+)$/.exec(content.toString('ascii', offset, end))
    if (!header) throw new Error('Missing UI object ' + name)
    bytes = content.subarray(end + 1, end + 1 + Number(header[1]))
    offset = end + 2 + bytes.length
  }
  if (name === 'web/index.html') {
    const prelude =
      '<meta name="modiff-edition" content="' + edition + '">' +
      '<!-- MoDiff website adds offline authoring transport and relocates public assets. -->' +
      '<meta name="referrer" content="no-referrer">' +
      "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; media-src 'self' blob: data:; worker-src 'self' blob:; base-uri 'none'; form-action 'none'\">" +
      '<link rel="license" href="/studio/posters/credits.txt">' +
      '<link rel="stylesheet" href="/studio/offline.css">' +
      '<script src="/studio/offline.js"></script>'
    bytes = bytes
      .toString()
      .replaceAll('="/assets/', '="/studio/assets/')
      .replace('="/favicon.ico', '="/studio/favicon.ico')
      .replace('<title>MoDiff</title>', '<title>MoDiff · Browser editor</title>' + prelude)
    if (!bytes.includes(prelude)) throw new Error('Unexpected client entry point')
  }
  if (name.endsWith('.css')) {
    bytes =
      '/* Website font URLs relocated under /studio/. */\n' +
      bytes.toString().replaceAll('/assets/', '/studio/assets/')
  }
  write(name.replace(/^web\//, ''), bytes)
}
const posters = await preparePosters(root, write)
const transport = readFileSync(resolve(assets, 'offline.js'), 'utf8')
const marker = /\/\* local thumbnails \*\/\s*\{\}/
if (!marker.test(transport)) throw new Error('Missing Studio thumbnail placeholder')
const catalogMarker = /\/\* catalog integrity \*\/\s*\{\}/
if (!catalogMarker.test(transport)) throw new Error('Missing Studio catalog placeholder')
const integrity = {}
write('offline.css', readFileSync(resolve(assets, 'offline.css')))
const locks = JSON.parse(readFileSync(resolve(assets, 'snapshot.json'), 'utf8'))
if (locks.revision !== revision) throw new Error('Catalog does not match the installed interface')
for (const name of ['nodes', 'catalog', 'tasks', 'operations', 'gallery']) {
  const raw = brotliDecompressSync(readFileSync(resolve(assets, name + '.json.br')), {
    maxOutputLength: 40_000_000,
  })
  if (createHash('sha256').update(raw).digest('hex') !== locks.hashes[name])
    throw new Error('Invalid catalog ' + name)
  const compressed = gzipSync(normalizeSnapshot(name, raw), { level: 8 })
  integrity[name] = { bytes: compressed.length, sha256: createHash('sha256').update(compressed).digest('hex') }
  write(name + '.bin', compressed)
}
write(
  'offline.js',
  transport.replace(marker, () => JSON.stringify(posters)).replace(catalogMarker, () => JSON.stringify(integrity)),
)
// The public directory is served verbatim. Never publish unrelated or stale files.
for (const directory of ['', 'assets/', 'licenses/', 'posters/']) {
  for (const entry of readdirSync(resolve(out, directory), { withFileTypes: true })) {
    if (!directory && entry.isDirectory() && ['assets', 'licenses', 'posters'].includes(entry.name)) continue
    if (!entry.isFile() || !generated.has(directory + entry.name))
      throw new Error(
        'Unlisted Studio file. Move it outside public/studio before building: ' + directory + entry.name,
      )
  }
}
console.log(
  'Prepared MoDiff Studio ' +
    revision.slice(0, 8) +
    ' with pinned metadata and ' +
    Object.keys(posters).length +
    ' local previews.',
)
