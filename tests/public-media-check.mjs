// node tests/public-media-check.mjs <copied QA root> <netlify|space> <wan|ace>
// Read the release, browser receipts and exported files. No site or profile access.
import assert from 'node:assert/strict'
import { existsSync, lstatSync, readFileSync, realpathSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { MEDIA_MODELS, mediaResources } from '../src/media/protocol.ts'
import { mediaCases, validateDownloaded, validateTransfer } from './media-evidence.mjs'

const origins = {
  netlify: 'https://modiff.sourav-das.in',
  space: 'https://sourav-das-modiff.static.hf.space',
}
const inputs = {
  wan: {
    prompt: 'A small red sailboat glides across a sunlit alpine lake, water ripples, the camera pans slowly.',
    seed: 821, steps: 30, negativePrompt: 'blurry, distorted, watermark',
  },
  ace: {
    prompt: 'Upbeat acoustic folk song with bright guitar, steady hand percussion and warm clear vocals.',
    seed: 821, steps: 8, lyrics: 'Morning light, open skies.',
  },
}
const empty = { caches: [], databases: [], storage: 0 }

function read(file) {
  assert.equal(relative(file, realpathSync(file)), '', 'Linked evidence path')
  const info = lstatSync(file)
  const limit = file.endsWith('.json') ? 1_000_000 : 12_000_000
  assert(info.isFile() && info.size > 0 && info.size <= limit, 'Invalid evidence file')
  return readFileSync(file)
}
const json = (file) => JSON.parse(read(file).toString('utf8'))

function checkCounts(r, idle) {
  assert.deepEqual(r.errors, [])
  assert.equal(r.unmeasured, 0)
  for (const key of ['external', 'bytes', 'gets', 'heads', 'probes', 'weightBytes', 'weightGets']) {
    assert(Number.isSafeInteger(r[key]) && r[key] >= 0, key)
    if (idle) assert.equal(r[key], 0, key + ' before consent')
  }
  assert(r.external >= r.gets + r.heads && r.gets >= r.weightGets + r.probes)
  assert(r.bytes >= r.weightBytes && r.weightGets >= r.weightFiles.length)
  assert.equal(r.weightBytes > 0, r.weightFiles.length > 0)
  const { weights } = mediaResources(r.task)
  assert.deepEqual(r.weightFiles, weights.filter((url) => r.weightFiles.includes(url)).sort())
}

function checkCache(state, task) {
  assert(Array.isArray(state.caches) && state.caches.includes('resource-cache-v1'))
  assert(Array.isArray(state.databases) && state.databases.includes('safetensors-cache-v1'))
  if (task === 'wan') assert(state.databases.includes('gguf-cache-v1'))
  assert(Number.isSafeInteger(state.storage) && state.storage > 0)
}

export function checkPublicMedia(root, target, task) {
  assert(typeof root === 'string' && root && !root.startsWith('--'))
  assert(typeof target === 'string' && Object.hasOwn(origins, target))
  assert(typeof task === 'string' && Object.hasOwn(inputs, task))
  const output = join(realpathSync(resolve(root)), 'output')
  const { build } = json(join(output, 'production', 'release.json'))
  assert.match(build, /^[a-f0-9]{64}$/)
  const origin = origins[target]
  const dir = join(output, 'media-' + task, 'private')
  const { workflow, format } = mediaCases[task]
  const { id: repo, revision } = MEDIA_MODELS[task]
  const path = (mode, name = 'record.json') => join(dir, mode, name)
  const present = (mode) => existsSync(path(mode))
  const blocked = present('blocked')
  assert.equal([blocked, present('cold'), present('resume')].filter(Boolean).length, 1, 'Ambiguous initial run')
  assert.equal(present('cached'), !blocked, 'Missing or unexpected cached run')
  const firstMode = blocked ? 'blocked' : present('resume') ? 'resume' : 'cold'
  const first = json(path(firstMode))
  const { platform, browser, series, attempt } = first
  assert(blocked ? platform === 'linux' : ['win32', 'darwin'].includes(platform))
  assert.match(browser, /^\d+\.\d+\.\d+\.\d+$/)
  assert.match(series, /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/)
  const identity = { build, origin, platform, browser, series, task, workflow, repo, revision, modelKey: task }

  function checkRun(r, mode, number, failed = false) {
    for (const [key, value] of Object.entries({ ...identity, mode, attempt: number })) assert.equal(r[key], value, key)
    assert.equal(r.upgradedFrom, undefined)
    assert.equal(r.confirmed, !blocked)
    checkCounts(r, blocked)
    if (mode === 'cold' || blocked) {
      assert.deepEqual(r.before, empty)
      assert.equal(r.listed, false)
    }
    if (!blocked) {
      assert.deepEqual(r.input, inputs[task])
      assert.equal(r[mode === 'cached' ? 'savedChoiceRestored' : 'freshChoice'], true)
      // Multiple resume attempts share one preflight file and one network
      // receipt. Only the numbered failure records survive earlier retries.
      if (failed && mode === 'resume') return
      const pre = json(path(mode, 'preflight.json'))
      for (const key of [...Object.keys(identity), 'mode', 'attempt', 'input', 'before', 'listed'])
        assert.deepEqual(pre[key], r[key], 'Review changed before generation (' + key + ')')
      assert.equal(pre.confirmed, false)
      checkCounts(pre, true)
    }
    const name = 'media-' + task + '-' + mode
    const network = json(join(output, 'private', name + '.json'))
    for (const [key, value] of Object.entries({ build, origin, platform, name })) assert.equal(network[key], value, key)
    assert.deepEqual(network.errors, [])
    assert.equal(network.unmeasured ?? 0, 0)
    assert.deepEqual(network.before, { ...r.before, secure: true })
    // A failed run exits before protect() writes its after snapshot.
    if (failed) return
    assert.equal(network.after.secure, true)
    assert.equal(network.downloaded, r.bytes)
    // requestfinished excludes aborted requests counted by the request event.
    assert(Number.isSafeInteger(network.requests) && network.requests >= r.gets + r.heads && network.requests <= r.external)
    validateTransfer(r)
    if (blocked) {
      assert.equal(r.result, undefined)
      assert.match(r.blockedReason, /GPU|adapter|driver|Linux/i)
      return
    }
    if (mode === 'cached') checkCache(network.before, task)
    checkCache(network.after, task)
    assert(Number.isSafeInteger(r.elapsedMs) && r.elapsedMs > 0)
    for (const key of ['saved', 'restored', 'listedAfter']) assert.equal(r[key], true, key)
    validateDownloaded(task, read(path(mode, 'result.' + format)), r.result, build)
  }

  if (blocked) {
    checkRun(first, 'blocked', undefined)
    return { ...identity, status: 'blocked', generated: false, reason: first.blockedReason }
  }
  const resumed = firstMode === 'resume'
  assert(Number.isSafeInteger(attempt) && (resumed ? attempt >= 2 && attempt <= 100 : attempt === 1))
  checkRun(first, firstMode, attempt)
  const cached = json(path('cached'))
  checkRun(cached, 'cached', attempt)
  const transfers = [first]
  for (let i = 1; i < attempt; ++i) {
    const mode = i === 1 ? 'cold' : 'resume'
    const failure = json(path(mode, i === 1 ? 'failure.json' : 'failure-' + i + '.json'))
    checkRun(failure, mode, i, true)
    assert.equal(failure.result, undefined, 'Prior attempt already produced media')
    transfers.push(failure)
  }
  // The complete set of pinned weight files must have been seen since the
  // empty profile, even when the last attempt needed only a few missing ranges.
  const files = new Set(transfers.flatMap((r) => r.weightFiles))
  assert.deepEqual([...files].sort(), mediaResources(task).weights.sort())
  const initialWeightBytes = transfers.reduce((total, r) => total + r.weightBytes, 0)
  assert(Number.isSafeInteger(initialWeightBytes) && initialWeightBytes > (task === 'wan' ? 5e9 : 10e9))
  return {
    ...identity, status: resumed ? 'resumed+cached' : 'cold+cached', generated: true, attempt, initialWeightBytes,
    identicalFiles: first.result.sha256 === cached.result.sha256,
    runs: [first, cached].map(({ mode, elapsedMs, weightBytes, result }) =>
      ({ mode, elapsedMs, weightBytes, sha256: result.sha256, duration: result.duration })),
  }
}

if (import.meta.main) {
  const args = process.argv.slice(2)
  assert.equal(args.length, 3, 'Usage: node tests/public-media-check.mjs <root> <netlify|space> <wan|ace>')
  console.log(JSON.stringify(checkPublicMedia(...args)))
}
