// Explicit opt-in. See DEVELOPMENT.md for costs, storage and evidence.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'vite'
import { invite } from '../scripts/edition.mjs'

const [, , live, ...selected] = process.argv
assert(invite && live === '--live', 'Use MODIFF_EDITION=invite and --live')
const linux = process.platform === 'linux'
const tasks = linux ? ['depth', 'caption'] : ['wan', 'ace', 'generate', 'depth', 'caption']
const modes = ['interrupt', 'resume', 'cached']
const server = await createServer({ server: { host: '127.0.0.1', port: 5174, strictPort: true } })
async function check(script, ...args) {
  const command = ['tests/' + script + '.mjs', '--dev=invite', ...args]
  console.log('Starting', ...command)
  const child = spawn(process.execPath, command, { stdio: 'inherit', windowsHide: true })
  const [code] = await once(child, 'exit')
  assert.equal(code, 0, command.join(' ') + ' failed')
}
try {
  await server.listen()
  if (!selected.length || selected.includes('preflight')) {
    await check('device-check', ...(linux ? [] : ['--compute']))
    await check('choose-run')
    await check('invite')
    if (linux) {
      await check('choose-run-live', '--live', '--task=blocked')
      for (const task of ['wan', 'ace']) await check('media-live', '--live', '--task=' + task, '--blocked')
    }
  }
  for (const entry of selected.length ? selected : tasks) {
    if (entry === 'preflight') continue
    const [task, mode, ...extra] = entry.split('/')
    assert(tasks.includes(task) && !extra.length && (mode === undefined || modes.includes(mode)))
    const media = task === 'wan' || task === 'ace'
    for (const step of mode ? [mode] : modes) {
      const flag = step === 'interrupt' && !media ? '--disconnect' : '--' + step
      await check(media ? 'media-live' : 'choose-run-live', '--live', '--task=' + task, flag)
    }
  }
} finally {
  await server.close()
}
