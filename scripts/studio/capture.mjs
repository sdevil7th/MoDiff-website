// Optional maintainer audit. Run from the website root after installing the
// paired MoDiff backend environment. Never called during ordinary site builds.
// Use a fresh git archive, never the operator's live app or local files.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { brotliCompressSync, constants, gunzipSync } from 'node:zlib'
import lock from './snapshot.json' with { type: 'json' }

const python = resolve('../MoDiff/.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python')
mkdirSync('.studio-build', { recursive: true })
const target = mkdtempSync('.studio-build/capture-')
const archive = resolve(target, 'source.tar')
const source = resolve(target, 'source')
mkdirSync(source)
execFileSync('git', ['-C', '../MoDiff', 'archive', '--format=tar', '--output=' + archive, lock.revision])
execFileSync('tar', ['-xf', archive, '-C', source])
execFileSync(python, ['-IBu', '-X', 'utf8', resolve('scripts/studio/capture.py')], {
  cwd: source,
  stdio: 'inherit',
})
const gallery = execFileSync('git', [
  '-C',
  '../MoDiff-client',
  'show',
  lock.gallerySource + ':public/template-gallery/manifest.json',
])
const hashes = {}
for (const name of ['nodes', 'catalog', 'tasks', 'operations', 'gallery']) {
  const raw = name === 'gallery' ? gallery : gunzipSync(readFileSync(resolve(target, name + '.json.gz')))
  hashes[name] = createHash('sha256').update(raw).digest('hex')
  const compressed = brotliCompressSync(raw, { params: { [constants.BROTLI_PARAM_QUALITY]: 6 } })
  writeFileSync(resolve(target, name + '.json.br'), compressed)
}
writeFileSync(resolve(target, 'snapshot.json'), JSON.stringify({ ...lock, hashes }, null, 2) + '\n')
console.log('Metadata staged for inspection under ' + target + '. No tracked files changed.')
if (Object.keys(hashes).some((name) => hashes[name] !== lock.hashes[name])) {
  throw new Error(
    'Recaptured metadata differs. Inspect the source, environment and decompressed files before updating snapshots.',
  )
}
console.log('All uncompressed metadata digests match.')
