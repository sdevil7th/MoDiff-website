/** Audit the finished static site without rebuilding or changing any published bytes. */
import { createHash } from 'node:crypto'
import { lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { gunzipSync } from 'node:zlib'
import pkg from '../package.json' with { type: 'json' }
import { paths } from '../src/core.ts'
import { buildId } from '../tests/browser-options.mjs'
import { pageMeta, staticHeaders } from './headers.ts'

const shells = ['index.html', ...Object.values(paths).map((path) => path.slice(1) + 'index.html')]
const required = new Set([
  ...shells,
  '_headers',
  '404.html',
  'robots.txt',
  'notices.txt',
  'CLIENT-LICENSE.txt',
  'modiff.svg',
  'gallery/credits.txt',
  'studio/index.html',
  'studio/offline.js',
  'studio/offline.css',
  'studio/LICENSE',
  'studio/THIRD_PARTY_LICENSES.txt',
  'studio/THIRD_PARTY_NOTICES.md',
  'studio/posters/credits.txt',
  ...['catalog', 'gallery', 'nodes', 'operations', 'tasks'].map((name) => 'studio/' + name + '.bin'),
])
const assets = [
  /^assets\/[\w.-]+-[\w-]{8}\.(?:js|mjs|css|woff2|wasm)$/,
  /^gallery\/[\w-]+\.webp$/,
  /^studio\/assets\/(?:[\w.-]+\.(?:js|css|png|svg|woff2?)|template-asset-source\.v1\.json)$/,
  /^studio\/licenses\/[\w.-]+\.txt$/,
  /^studio\/posters\/[a-f0-9]{64}\.webp$/,
]
// Match high-confidence patterns and never echo matched values in CI logs.
const secret =
  /(?:\b(?:hf_|gh[pousr]_)[a-z0-9]{25,}|\bgithub_pat_[a-z0-9_]{25,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|\bBearer [a-z0-9_.-]{20,}|X-Amz-Signature=[a-z0-9]{16,})/i
const localPath = /(?:[a-z]:[\\/]+users[\\/]+[\w.-]+[\\/]|\/(?:home|Users)\/[\w.-]+\/|file:\/\/\/)/i

// The desktop catalog still describes desktop models and their licenses.
// Look for the private browser integration itself, including stale chunks.
const restricted = /bd53e520a64472adaff780da0b2f2d7eb1605e30|b93a7ee713758252c555be4210c00540df954dc2|qwen-image-2\.1-turbo-Q3_K_M\.gguf|Qwen3-VL-8B-Instruct-Q3_K_M\.gguf|private research evaluation only|modiff-web-beta\.jovialkayak512\.chatgpt\.site/i
const restrictedHost = /fc13ba1986fcb905854dc8de2f52eee395f49b5b|Qwen Research License|The edit returned an unexpected image size/i

function ensure(condition, message) {
  if (!condition) throw Error(message)
}

function checkHeaders(text) {
  ensure(text === staticHeaders(), 'Unexpected deployment headers')
  for (const scope of ['/*', '/studio/*']) {
    const blocks = text.split(/\r?\n(?=\S)/).filter((block) => block.split(/\r?\n/)[0].trim() === scope)
    ensure(blocks.length === 1, 'Expected one header block for ' + scope)
    const headers = blocks[0]
    const studio = scope === '/studio/*'
    if (!studio) {
      ensure(/^\s*X-Robots-Tag:\s*noindex\b/im.test(headers), 'Missing beta noindex header')
      ensure(/^\s*X-Content-Type-Options:\s*nosniff\s*$/im.test(headers), 'Missing nosniff header')
      ensure(/^\s*Referrer-Policy:\s*no-referrer\s*$/im.test(headers), 'Missing no-referrer header')
      ensure(headers.includes('geolocation=(), microphone=(), camera=()'), 'Missing permissions restrictions')
    }
    const policies = [...headers.matchAll(/^\s*Content-Security-Policy:\s*(.+)$/gim)]
    ensure(policies.length === 1, 'Expected one CSP for ' + scope)
    const directives = policies[0][1].split(';').map((value) => value.trim())
    for (const rule of [
      "default-src 'none'",
      "frame-ancestors 'self'",
      "object-src 'none'",
      "base-uri 'none'",
      "form-action 'none'",
      studio ? "script-src 'self'" : "script-src 'self' 'wasm-unsafe-eval'",
      studio ? "connect-src 'self'" : "connect-src 'self' https://huggingface.co https://*.hf.co",
    ]) {
      const name = rule.split(' ')[0]
      const values = directives.filter((d) => d.split(/\s/)[0].toLowerCase() === name)
      ensure(values.length === 1 && values[0] === rule, 'Unexpected ' + name + ' policy for ' + scope)
    }
  }
}

export function audit(root = 'dist') {
  ensure(lstatSync(root).isDirectory(), 'Expected an unlinked site directory')
  const read = (path) => readFileSync(join(root, path), 'utf8')
  const editionOf = (html) => {
    const markers = [...html.matchAll(/<meta name="modiff-edition" content="([^"]+)"/g)]
    ensure(markers.length === 1 && ['invite', 'owner'].includes(markers[0][1]), 'Missing or ambiguous build edition')
    return markers[0][1]
  }
  const entry = lstatSync(join(root, 'index.html'))
  ensure(entry.isFile() && entry.nlink === 1 && entry.size > 0 && entry.size < 20 * 1024 * 1024,
    'Missing or invalid entry point')
  const edition = editionOf(read('index.html'))
  const files = [],
    seen = new Set()
  function walk(directory) {
    for (const name of readdirSync(join(root, directory))) {
      const path = directory + name
      ensure(
        /^[\w-][\w.-]*$/.test(name) && !name.includes('..') && !seen.has(path.toLowerCase()),
        'Unsafe or duplicate artifact path',
      )
      seen.add(path.toLowerCase())
      const local = join(root, path)
      const stat = lstatSync(local)
      if (stat.isDirectory()) {
        ensure(
          /^(?:assets|gallery|studio(?:\/(?:assets|licenses|posters))?)$/.test(path) ||
            shells.includes(path + '/index.html'),
          'Unexpected release directory ' + path,
        )
        walk(path + '/')
        continue
      }
      ensure(stat.isFile() && stat.nlink === 1, 'Linked or non-regular artifact ' + path)
      ensure(
        required.has(path) ||
          ['sitemap.xml', 'studio/favicon.ico'].includes(path) ||
          assets.some((re) => re.test(path)),
        'Unexpected release file ' + path,
      )
      ensure(stat.size > 0 && stat.size < 20 * 1024 * 1024, 'Invalid artifact size ' + path)
      const bytes = readFileSync(local)
      if (!/\.(?:wasm|webp|png|ico|woff2?)$/.test(path)) {
        const text = (
          path.endsWith('.bin') ? gunzipSync(bytes, { maxOutputLength: 40_000_000 }) : bytes
        ).toString()
        ensure(!secret.test(text) && !localPath.test(text), 'Possible credential or local path in ' + path)
        if (edition === 'invite') {
          ensure(!restricted.test(text) && (path.startsWith('studio/') || !restrictedHost.test(text)),
            'Owner-only browser integration in ' + path)
        }
      }
      files.push({ path, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') })
    }
  }
  walk('')
  const names = new Set(files.map(({ path }) => path))
  for (const path of required) ensure(names.has(path), 'Missing release file ' + path)
  for (const name of ['assist', 'probe', 'runtime', 'upscale', 'media']) {
    ensure(
      files.filter(({ path }) => path.startsWith('assets/' + name + '.worker-') && path.endsWith('.js')).length ===
        1,
      'Expected one ' + name + ' worker',
    )
  }
  ensure(files.filter(({ path }) => path.endsWith('.wasm')).length === 1, 'Expected one WASM asset')
  checkHeaders(read('_headers'))
  for (const path of [...shells, '404.html']) {
    ensure(read(path).includes('<head>' + pageMeta), 'Missing early browser policy in ' + path)
  }
  ensure(/^Disallow:\s*\/\s*$/m.test(read('robots.txt')), 'Expected beta indexing restriction')
  ensure(read('notices.txt').includes('Created using Bonsai Image by Prism ML'), 'Missing Bonsai attribution')
  for (const path of [...shells, 'studio/index.html']) {
    const html = read(path)
    ensure(editionOf(html) === edition, 'Mixed build editions in ' + path)
    if (path !== 'studio/index.html') {
      ensure(
        html.includes('<meta name="modiff-version" content="' + pkg.version + '"'),
        'Version mismatch in ' + path,
      )
      ensure(html.includes('<meta name="robots" content="noindex"'), 'Missing beta noindex in ' + path)
    }
    const scripts = [...html.matchAll(/<script\b([^>]*)>/gi)]
    ensure(scripts.length > 0, 'Missing entry script in ' + path)
    for (const [, attrs] of scripts) {
      const src = /\ssrc="\/([\w./-]+)(?:\?[^"]*)?"/.exec(attrs)?.[1]
      ensure(src?.endsWith('.js') && names.has(src), 'Missing or external script in ' + path)
    }
    for (const [, attrs] of html.matchAll(/<link\b([^>]*)>/gi)) {
      if (/\srel="canonical"/i.test(attrs)) continue
      const href = /\shref="\/([\w./-]+)(?:\?[^"]*)?"/.exec(attrs)?.[1]
      ensure(names.has(href), 'Missing or external asset in ' + path)
    }
  }
  files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
  return { version: pkg.version, edition, build: buildId(root), bytes: files.reduce((n, file) => n + file.bytes, 0), files }
}

// Require a new private receipt under output/. Never overwrite a file or follow a link to the public tree.
function save(path, manifest) {
  const parts = relative(process.cwd(), resolve(path)).split(sep)
  ensure(parts[0] === 'output' && parts.length > 1 && path.endsWith('.json'), 'Use a new JSON file under output/')
  let dir = '.'
  for (const part of parts.slice(0, -1)) {
    dir = join(dir, part)
    if (!lstatSync(dir, { throwIfNoEntry: false })) mkdirSync(dir)
    ensure(lstatSync(dir).isDirectory(), 'Refusing linked manifest directory')
  }
  writeFileSync(join(dir, parts.at(-1)), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' })
}

if (import.meta.main) {
  const [mode, path] = process.argv.slice(2)
  ensure(
    !mode || (['--out', '--check'].includes(mode) && path && process.argv.length === 4),
    'Use --out or --check with one manifest path',
  )
  const manifest = audit()
  if (mode === '--out') save(path, manifest)
  if (mode === '--check')
    ensure(
      isDeepStrictEqual(manifest, JSON.parse(readFileSync(path, 'utf8'))),
      'Static build differs from manifest',
    )
  console.log(
    'Verified MoDiff Web',
    manifest.version,
    manifest.edition,
    manifest.files.length,
    'files',
    manifest.bytes,
    'bytes',
    manifest.build,
  )
}
