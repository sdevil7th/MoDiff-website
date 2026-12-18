// Use isolated profiles on each machine. --image opts into ~3.3 GB of additional weights.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { publicServer } from '../output/production/server.mjs'
import { buildId } from './browser-options.mjs'
import { readFileSync } from 'node:fs'

const flags = process.argv.slice(2)
assert(flags.includes('--live') && flags.every((flag) => ['--live', '--image', '--cached-image'].includes(flag)))
assert(!(flags.includes('--image') && flags.includes('--cached-image')))
const linux = process.platform === 'linux'
assert(linux || ['win32', 'darwin'].includes(process.platform))
const build = buildId()
assert.equal(JSON.parse(readFileSync('output/production/release.json', 'utf8')).build, build)
const netlify = '--public=local-netlify'
const space = '--public=local-space'
const servers = [publicServer(true), publicServer(false)]
const failures = []

async function run(test, ...args) {
  const command = ['tests/' + test + '.mjs', ...args]
  console.log('Running node', ...command)
  const proc = spawn(process.execPath, command, {
    env: { ...process.env, MODIFF_EDITION: 'invite', MODIFF_UI_DIST: 'dist' },
    stdio: ['ignore', 'inherit', 'inherit'],
  })
  const [code] = await once(proc, 'exit')
  if (code !== 0) failures.push(command.join(' '))
  return code === 0
}
async function twice(target, task) {
  const args = [target, '--live', '--task=' + task]
  const ok = await run('choose-run-live', ...args, ...(task === 'depth' ? ['--drop-runtime-part'] : []))
  if (ok) await run('choose-run-live', ...args, '--cached', ...(task === 'caption' ? ['--drop-runtime-part'] : []))
}
async function gpu() {
  const available = await run('device-check', netlify, ...(linux ? [] : ['--compute']))
  if (linux) await run('choose-run-live', netlify, '--live', '--task=blocked')
  else if (available && flags.includes('--image')) await twice(netlify, 'generate')
  else if (available && flags.includes('--cached-image'))
    await run('choose-run-live', netlify, '--live', '--task=generate', '--cached')
  for (const task of ['wan', 'ace'])
    await run('media-live', space, '--live', '--task=' + task, linux ? '--blocked' : '--review-only')
}
async function browser() {
  await run('hub-browser')
  await run('space-frame')
  await run('private-frame', netlify)
  for (const target of [netlify, space]) await run('invite', target)
  await twice(netlify, 'depth')
  await twice(space, 'caption')
}
try {
  for (const [i, server] of servers.entries()) {
    server.listen(4962 + i, '127.0.0.1')
    await once(server, 'listening')
  }
  await Promise.all([browser(), gpu()])
  assert.deepEqual(failures, [])
  console.log('Public rehearsal passed', process.platform, build)
} finally {
  for (const server of servers) server.close()
}
