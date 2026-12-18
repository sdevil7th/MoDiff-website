// Run the standard build with one inherited edition across npm, Studio and
// Vite workers. Keep the checked invite artifact when dist is later rebuilt.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, lstatSync, mkdirSync } from 'node:fs'
import { audit } from './release.mjs'

const job = process.argv[2]
assert(['build', 'verify'].includes(job) && process.env.npm_execpath)
function run(...args) {
  const result = spawnSync(process.execPath, args, {
    env: { ...process.env, MODIFF_EDITION: 'invite', MODIFF_UI_DIST: 'dist' },
    stdio: 'inherit',
  })
  if (result.error) throw result.error
  if (result.status !== 0) process.exit(result.status ?? 1)
}
run(process.env.npm_execpath, 'run', job)
const manifest = audit()
assert.equal(manifest.edition, 'invite')
if (job === 'verify') {
  run('tests/invite.mjs')
  run('tests/invite-worker.mjs')
}
for (const path of ['output', 'output/releases']) {
  if (!existsSync(path)) mkdirSync(path)
  assert(lstatSync(path).isDirectory())
}
const snapshot = 'output/releases/invite-' + manifest.build
if (!existsSync(snapshot)) cpSync('dist', snapshot, { recursive: true, force: false, errorOnExist: true })
assert.deepEqual(audit(snapshot), manifest)
console.log('Verified invite artifact', snapshot)
