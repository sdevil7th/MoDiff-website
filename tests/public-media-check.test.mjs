import assert from 'node:assert/strict'
import { mkdirSync, mkdtempDisposableSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { MEDIA_MODELS, mediaResources } from '../src/media/protocol.ts'
import { digest } from './private-origin.mjs'
import { checkPublicMedia } from './public-media-check.mjs'

// Synthetic, offline evidence only. No profile, model or real release needed.
function fixture(t, mode) {
  const temp = mkdtempDisposableSync(join(tmpdir(), 'modiff-media-evidence-'))
  t.after(() => temp.remove())
  const root = temp.path
  const blocked = mode === 'blocked'
  const task = blocked ? 'wan' : 'ace'
  const dir = 'media-' + task + '/private/'
  const path = (file) => join(root, 'output', file)
  const put = (file, value) => {
    mkdirSync(dirname(path(file)), { recursive: true })
    writeFileSync(path(file), Buffer.isBuffer(value) ? value : JSON.stringify(value))
  }
  const identity = {
    build: 'a'.repeat(64), origin: 'https://sourav-das-modiff.static.hf.space',
    platform: blocked ? 'linux' : 'darwin', errors: [],
  }
  put('production/release.json', { build: identity.build })
  const empty = { caches: [], databases: [], storage: 0 }
  const full = { caches: ['resource-cache-v1'], databases: ['safetensors-cache-v1'], storage: 3 }
  const idle = { external: 0, heads: 0, gets: 0, bytes: 0, probes: 0, weightFiles: [], weightGets: 0, weightBytes: 0 }
  const base = {
    ...identity, ...idle, task, repo: MEDIA_MODELS[task].id, revision: MEDIA_MODELS[task].revision, modelKey: task,
    browser: '159.0.8154.108', series: '12ef8279-1b7d-4da3-860e-950ac20bfad4', before: empty,
    workflow: blocked ? 'text_to_video' : 'text_to_audio', listed: false, unmeasured: 0, confirmed: false,
  }
  const network = (r, failed = false) => {
    const name = 'media-' + task + '-' + r.mode
    put('private/' + name + '.json', {
      ...identity, name, before: { ...r.before, secure: true },
      after: failed ? undefined : { ...(blocked ? empty : full), secure: true },
      requests: failed ? 0 : r.external, downloaded: failed ? 0 : r.bytes,
    })
  }
  const check = () => checkPublicMedia(root, 'space', task)
  if (blocked) {
    const r = { ...base, mode, blockedReason: 'WebGPU unavailable' }
    put(dir + 'blocked/record.json', r)
    network(r)
    return { check }
  }
  const samples = 240000
  const wav = Buffer.alloc(samples * 8 + 44)
  wav.write('RIFF')
  wav.writeUInt32LE(wav.length - 8, 4)
  wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(3, 20)
  wav.writeUInt16LE(2, 22)
  wav.writeUInt32LE(48000, 24)
  wav.writeUInt32LE(48000 * 8, 28)
  wav.writeUInt16LE(8, 32)
  wav.writeUInt16LE(32, 34)
  wav.write('data', 36)
  wav.writeUInt32LE(wav.length - 44, 40)
  for (let i = 44; i < wav.length; i += 4) wav.writeFloatLE(i & 8 ? 0.125 : -0.125, i)
  const result = { sha256: digest(wav), channels: 2, samples, sampleRate: 48000, duration: 5, rms: [0.125, 0.125] }
  const input = {
    prompt: 'Upbeat acoustic folk song with bright guitar, steady hand percussion and warm clear vocals.',
    seed: 821, steps: 8, lyrics: 'Morning light, open skies.',
  }
  const weights = mediaResources(task).weights.sort()
  const run = (name, attempt, weightFiles, bytes, failed = false) => {
    const location = dir + name + '/'
    const pre = { ...base, input, mode: name, attempt, before: name === 'cold' ? empty : full }
    if (name === 'cached') Object.assign(pre, { listed: true, savedChoiceRestored: true })
    else pre.freshChoice = true
    put(location + 'preflight.json', pre)
    const gets = weightFiles.length
    const r = { ...pre, confirmed: true, external: gets, bytes, gets, weightGets: gets, weightFiles, weightBytes: bytes }
    if (!failed) {
      Object.assign(r, { saved: true, restored: true, listedAfter: true, elapsedMs: 9000, result })
      put(location + 'result.wav', wav)
    }
    put(location + (failed ? 'failure.json' : 'record.json'), r)
    network(r, failed)
  }
  if (mode === 'resume') {
    run('cold', 1, weights.slice(0, 2), 2e9, true)
    run('resume', 2, weights.slice(2), 9e9)
  } else run('cold', 1, weights, 11e9)
  run('cached', mode === 'resume' ? 2 : 1, [], 0)
  const reject = (file, change) => {
    const previous = readFileSync(path(file))
    const data = JSON.parse(previous)
    change(data)
    put(file, data)
    assert.throws(check)
    put(file, previous)
  }
  return { check, root, reject, dir, put }
}

test('public media checks bind consent, network and saved model to both real exports', (t) => {
  const { root, check, dir, reject, put } = fixture(t, 'cold')
  assert.equal(check().status, 'cold+cached')
  assert.throws(() => checkPublicMedia(root, 'netlify', 'ace'))
  assert.throws(() => checkPublicMedia(root, 'space', '../ace'))
  reject('production/release.json', (r) => { r.build = 'b'.repeat(64) })
  reject(dir + 'cold/preflight.json', (r) => { r.external++ })
  reject(dir + 'cold/record.json', (r) => { r.before.storage++ })
  reject(dir + 'cached/record.json', (r) => { r.series = '24a9aab9-7c0a-49a4-abfc-0234b002b267' })
  reject(dir + 'cached/record.json', (r) => { r.savedChoiceRestored = false })
  reject(dir + 'cached/record.json', (r) => { r.weightGets++ })
  reject('private/media-ace-cached.json', (r) => { r.after.secure = false })
  reject('private/media-ace-cold.json', (r) => { r.downloaded-- })
  put(dir + 'cached/result.wav', Buffer.from('invalid'))
  assert.throws(check, /Download differs/)
})

test('resumed completion requires the failed cold transfer and every weight', (t) => {
  const { check, reject, dir } = fixture(t, 'resume')
  const summary = check()
  assert.equal(summary.status, 'resumed+cached')
  assert.equal(summary.initialWeightBytes, 11e9)
  reject(dir + 'cold/failure.json', (r) => { r.weightFiles.pop() })
  reject(dir + 'resume/record.json', (r) => { r.attempt++ })
})

test('the unavailable adapter path never counts as a generation', (t) => {
  const { check } = fixture(t, 'blocked')
  assert.equal(check().generated, false)
  assert.equal(check().status, 'blocked')
})
