// Run after preparing assets for one edition. This starts the live Vite
// development middleware, even in CI. The default check downloads no models.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'vite'
import { edition, invite } from '../scripts/edition.mjs'

const live = process.argv.includes('--live')
// This explicit opt-in downloads about 19.5 GB on each supported GPU host.
const all = process.argv.includes('--all-workflows')
const linux = process.platform === 'linux'
assert(!all || (live && invite), 'Use --live --all-workflows with MODIFF_EDITION=invite')
const generate = process.argv.includes('--generate') || (all && !linux)
assert(!generate || (live && process.platform !== 'linux'))
const server = await createServer({
  server: { host: '127.0.0.1', port: invite ? 5174 : 5173, strictPort: true },
})
async function check(name, ...args) {
  const child = spawn(process.execPath, ['tests/' + name + '.mjs', '--dev=' + edition, ...args], {
    stdio: 'inherit',
    windowsHide: true,
  })
  const [code] = await once(child, 'exit')
  assert.equal(code, 0, [name, ...args].join(' ') + ' failed')
}
async function threeRuns(name, task) {
  for (const flags of [[], ['--cached'], ['--cached', '--new-draft']])
    await check(name, '--live', '--task=' + task, ...flags)
}
try {
  await server.listen()
  if (!live) await check('dev-workers')
  if (all) {
    await check('device-check', ...(linux ? [] : ['--compute']))
    await check('choose-run')
    await check('invite')
  }
  if (live) {
    for (const task of ['wan', 'ace']) {
      if (all && !linux) await threeRuns('media-live', task)
      else await check('media-live', '--live', '--task=' + task, linux ? '--blocked' : '--review-only')
    }
    if (linux) await check('choose-run-live', '--live', '--task=blocked')
    if (generate) await threeRuns('choose-run-live', 'generate')
    for (const task of ['depth', 'caption']) await threeRuns('choose-run-live', task)
  }
  if (!all) {
    await check('choose-run')
    if (invite) await check('invite')
  }
} finally {
  await server.close()
}
