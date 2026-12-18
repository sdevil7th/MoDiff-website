import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { test } from 'node:test'
import { gzipSync } from 'node:zlib'
import pkg from '../package.json' with { type: 'json' }
import { paths } from '../src/core.ts'
import { pageMeta, staticHeaders } from '../scripts/headers.ts'
import { audit } from '../scripts/release.mjs'
import { buildId } from './browser-options.mjs'

// npm test runs before the website build. Use a tiny isolated site with no model or browser dependencies.
function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'modiff-release-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const root = join(cwd, 'dist')
  const put = (name, data = 'test') => {
    const path = join(root, name)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, data)
    return path
  }
  const shell =
    '<head>' +
    pageMeta +
    '<meta name="modiff-version" content="' +
    pkg.version +
    '" /><meta name="robots" content="noindex"><meta name="modiff-edition" content="invite">' +
    '<link rel="stylesheet" href="/assets/index-12345678.css"><script src="/assets/index-12345678.js"></script>'
  put('index.html', shell)
  for (const route of Object.values(paths)) put(route.slice(1) + 'index.html', shell)
  put('studio/index.html', '<meta name="modiff-edition" content="invite"><script src="/studio/offline.js"></script>')
  for (const file of [
    '404.html',
    'CLIENT-LICENSE.txt',
    'modiff.svg',
    'gallery/credits.txt',
    'studio/LICENSE',
    'studio/THIRD_PARTY_LICENSES.txt',
    'studio/THIRD_PARTY_NOTICES.md',
    'studio/posters/credits.txt',
    'studio/offline.js',
    'studio/offline.css',
    'assets/index-12345678.js',
    'assets/index-12345678.css',
    'assets/ort-12345678.wasm',
  ])
    put(file)
  for (const name of ['assist', 'probe', 'runtime', 'upscale', 'media']) put('assets/' + name + '.worker-12345678.js')
  for (const name of ['catalog', 'nodes', 'operations', 'tasks', 'gallery'])
    put('studio/' + name + '.bin', gzipSync('{}'))
  put('notices.txt', 'Created using Bonsai Image by Prism ML')
  put('404.html', '<head>' + pageMeta)
  put('robots.txt', 'User-agent: *\nDisallow: /\n')
  put('_headers', staticHeaders())
  const run = (...args) =>
    spawnSync(process.execPath, [resolve('scripts/release.mjs'), ...args], { cwd, encoding: 'utf8' })
  return { root, cwd, put, run, shell }
}

test('invite audit rejects a mixed editor, a stale worker and private model notices', (t) => {
  const { root, put } = fixture(t)
  assert.equal(audit(root).edition, 'invite')
  const studio = readFileSync(join(root, 'studio/index.html'), 'utf8')
  put('studio/index.html', studio.replace('invite', 'owner'))
  assert.throws(() => audit(root), /Mixed build editions/)
  put('studio/index.html', studio)
  put('assets/media.worker-12345678.js', 'qwen-image-2.1-turbo-Q3_K_M.gguf')
  assert.throws(() => audit(root), /Owner-only/)
  put('assets/media.worker-12345678.js', 'test')
  put('notices.txt', 'Created using Bonsai Image by Prism ML · Qwen Research License')
  assert.throws(() => audit(root), /Owner-only/)
})

test('release receipts identify every file, match the browser test build and detect byte drift', (t) => {
  const { root, cwd, put, run } = fixture(t)
  const digest = buildId(root)
  const file = 'output/preview/site.json'
  assert.equal(run('--out', file).status, 0)
  const manifest = JSON.parse(readFileSync(join(cwd, file), 'utf8'))
  assert.deepEqual(audit(root), manifest)
  assert.equal(manifest.build, digest)
  assert.equal(manifest.version, pkg.version)
  assert.equal(
    manifest.bytes,
    manifest.files.reduce((n, file) => n + file.bytes, 0),
  )
  assert.equal(run('--check', file).status, 0)
  put('studio/offline.css', 'different')
  assert.match(run('--check', file).stderr, /differs from manifest/)
})

test('release audit rejects extra files, model data, private paths and secrets without printing credentials', (t) => {
  const { root, put } = fixture(t)
  for (const name of [
    '.env.local',
    'debug.log',
    'assets/model.onnx',
    'studio/tokens.json',
    'assets/trace.js.map',
  ]) {
    const file = put(name)
    assert.throws(() => audit(root), /artifact path|Unexpected release/)
    rmSync(file)
  }
  const secret = 'hf_' + 'A'.repeat(32)
  for (const value of [
    secret,
    '/home/example/project',
    'C:\\Users\\example\\file',
    '-----BEGIN PRIVATE KEY-----',
  ]) {
    put('studio/nodes.bin', gzipSync(value))
    assert.throws(
      () => audit(root),
      (e) => /credential or local path/.test(e.message) && !e.message.includes(value),
    )
  }
})

test('release audit rejects broken routes, invalid version, external scripts, changed headers and missing notices', (t) => {
  const { root, put, shell } = fixture(t)
  const page = 'playground/index.html'
  put(page, shell.replace(pageMeta, ''))
  assert.throws(() => audit(root), /early browser policy/)
  put(page, shell.replace(pkg.version, '0.0.0'))
  assert.throws(() => audit(root), /Version mismatch/)
  put(page, shell.replace('/assets/index-12345678.js', 'https://example.org/sample.js'))
  assert.throws(() => audit(root), /external script/)
  put(page, shell.replace('/assets/index-12345678.css', '/missing.css'))
  assert.throws(() => audit(root), /external asset/)
  put(page, shell)
  put('_headers', staticHeaders().replace("connect-src 'self'", 'connect-src *'))
  assert.throws(() => audit(root), /deployment headers/)
  put('_headers', staticHeaders())
  rmSync(join(root, 'studio/LICENSE'))
  assert.throws(() => audit(root), /Missing release file/)
})

test('a release cannot traverse a linked folder or write its own receipt into dist', (t) => {
  const { root, cwd, run } = fixture(t)
  const original = buildId(root)
  const link = process.platform === 'win32' ? 'junction' : 'dir'
  assert.match(run('--out', 'dist/site.json').stderr, /under output/)
  symlinkSync(root, join(cwd, 'output'), link)
  assert.match(run('--out', 'output/receipt.json').stderr, /linked manifest directory/)
  assert.equal(buildId(root), original)
  symlinkSync(cwd, join(root, 'assets', 'escape'), link)
  assert.throws(() => audit(root), /Linked or non-regular/)
})
