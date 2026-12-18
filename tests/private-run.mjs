// Run in an interactive terminal. A single in-memory line supplies the origin
// and site credential to the tests via pipes. Remote runs use SSH standard input.
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import assert from 'node:assert/strict'

const remote = process.argv[2] === '--ssh'
const args = process.argv.slice(remote ? 5 : 2)
const tests = {
  check: ['private-check'],
  preflight: ['private-check', '--require-headers'],
  framing: ['private-frame'],
  shared: ['studio-shared-cache', '--live'],
  choose: ['choose-run-live', '--live', '--task=generate'],
  chooseResume: ['choose-run-live', '--live', '--task=generate', '--resume'],
  warm: ['choose-run-live', '--live', '--task=generate', '--cached'],
  newWarm: ['choose-run-live', '--live', '--task=generate', '--cached', '--new-draft'],
  depth: ['choose-run-live', '--live', '--task=depth'],
  depthWarm: ['choose-run-live', '--live', '--task=depth', '--cached'],
  newDepthWarm: ['choose-run-live', '--live', '--task=depth', '--cached', '--new-draft'],
  stop: ['choose-run-live', '--live', '--task=depth', '--interrupt'],
  caption: ['choose-run-live', '--live', '--task=caption'],
  captionWarm: ['choose-run-live', '--live', '--task=caption', '--cached'],
  newCaptionWarm: ['choose-run-live', '--live', '--task=caption', '--cached', '--new-draft'],
  captionStop: ['choose-run-live', '--live', '--task=caption', '--interrupt'],
  blocked: ['choose-run-live', '--live', '--task=blocked'],
  inspect: ['private-check', '--inspect-only'],
  studio: ['private-studio'],
  ownerBindings: ['owner-bindings'],
  invite: ['invite'],
  inviteWorker: ['invite-worker'],
  gpu: ['device-check', '--compute'],
  passive: ['device-check'],
  generation: ['live', '--live', '--studio', '--sizes'],
  upscale: ['scale-ui', '--live'],
  tools: ['tools-live', '--live', '--generated', '--speech'],
  vision: ['vision-live', '--live', '--generated'],
  cached: ['vision-live', '--live', '--generated', '--cached'],
  cancel: ['private-cancel'],
  desktop: ['handoff', '--slow', '--previous-output'],
}
for (const [task, name] of [
  ['generate', 'chooseUpgrade'],
  ['caption', 'captionUpgrade'],
  ['depth', 'depthUpgrade'],
])
  tests[name] = ['choose-run-live', '--live', '--task=' + task, '--cached', '--new-draft', '--upgrade']
// Named qwen/multi runs are an explicit research evaluation. A passive UI
// check never receives the restricted opt-in or starts a GPU operation.
for (const key of ['wan', 'ace', 'qwen', 'multi']) {
  const base = ['media-live', '--live', '--task=' + key]
  tests[key + 'Blocked'] = [...base, '--blocked']
  if (key === 'qwen' || key === 'multi') base.push('--research-evaluation')
  tests[key] = base
  tests[key + 'Resume'] = [...base, '--resume']
  tests[key + 'Upgrade'] = [...base, '--upgrade']
  if (key === 'ace') tests.aceRepair = [...base, '--repair']
  tests[key + 'Warm'] = [...base, '--cached']
  tests['new' + key[0].toUpperCase() + key.slice(1) + 'Warm'] = [...base, '--cached', '--new-draft']
  if (key === 'multi') tests.multiShared = [...base, '--reuse-qwen']
}
assert(args.length && args.every((name) => Object.hasOwn(tests, name)))
if (process.stdin.isTTY) {
  process.stdin.setRawMode(true)
  console.log('Private input ready')
}
let input = ''
for await (const chunk of process.stdin) {
  input += chunk.toString()
  if (input.includes('\n') || input.includes('\r')) break
}
if (process.stdin.isTTY) process.stdin.setRawMode(false)
process.stdin.pause()
let config
try {
  config = JSON.parse(input.trim())
} catch {
  throw Error('Invalid private input')
}
assert(config.token && typeof config.token === 'string')
async function run(cmd, argv) {
  const proc = spawn(cmd, argv, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
  const done = once(proc, 'close')
  proc.stdin.on('error', () => {})
  proc.stdin.end(JSON.stringify(config) + '\n')
  for (const stream of [proc.stdout, proc.stderr]) {
    let partial = ''
    stream.setEncoding('utf8')
    stream.on('data', (chunk) => {
      const lines = (partial + chunk).split(/\r?\n/)
      partial = lines.pop()
      for (const line of lines) {
        const cleaned = line.replaceAll(config.token, '[private]').replace(/https?:\/\/\S+\?\S+/g, '[URL]')
        console.log(cleaned)
      }
    })
  }
  const [status] = await done
  return status ?? 1
}
if (remote) {
  const [, , , host, dir] = process.argv
  assert(/^[\w-]+@[\w.-]+$/.test(host) && /^\/[\w./-]+$/.test(dir) && !dir.includes('..'))
  const node = dir.startsWith('/Users/')
    ? '../node-v24.12.0-darwin-arm64/bin/node'
    : '$HOME/.nvm/versions/node/v24.12.0/bin/node'
  process.exitCode = await run('ssh', [
    '-T',
    '-o',
    'BatchMode=yes',
    '-o',
    'StrictHostKeyChecking=yes',
    '-o',
    'ServerAliveInterval=12',
    host,
    'umask 077; cd ' + dir + ' && ' + node + ' tests/private-run.mjs ' + args.join(' '),
  ])
} else {
  for (const name of args) {
    if (
      process.platform === 'linux' &&
      ['gpu', 'generation', 'upscale', 'choose', 'chooseResume', 'warm', 'newWarm', 'chooseUpgrade'].includes(name)
    )
      throw Error('Passive Linux checks only.')
    const [file, ...flags] = tests[name]
    if (file === 'media-live' && process.platform === 'linux' && !flags.includes('--blocked'))
      throw Error('Passive Linux checks only.')
    if (file === 'vision-live' && process.platform !== 'darwin') flags.push('--strict-ocr')
    console.log('Starting', name)
    const code = await run(process.execPath, ['tests/' + file + '.mjs', '--private', ...flags])
    console.log('Finished', name, code)
    if (code !== 0) {
      process.exitCode = code
      break
    }
  }
}
