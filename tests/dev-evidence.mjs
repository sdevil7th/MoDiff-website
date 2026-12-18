// node tests/dev-evidence.mjs output/dev-full [win|mac|strix] [--input=path/to/input.png]
// Verify only the recorded development visits and their downloads. No dev
// server, release tree, browser profile or authentication state is required.
import assert from 'node:assert/strict'
import { lstatSync, readFileSync, realpathSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import sharp from 'sharp'
import { ASSIST_MODELS, cacheName } from '../src/assist/protocol.ts'
import { MEDIA_MODELS } from '../src/media/protocol.ts'
import { mediaCases, validateDownloaded, validateTransfer } from './media-evidence.mjs'
import { digest } from './private-origin.mjs'

const platforms = { win: 'win32', mac: 'darwin', strix: 'linux' }
const origin = 'http://127.0.0.1:5174'
const modes = ['cold', 'cached', 'new-cached']
const workflows = {
  generate: 'text_to_image',
  depth: 'depth_estimation',
  caption: 'image_to_text',
  wan: mediaCases.wan.workflow,
  ace: mediaCases.ace.workflow,
}
// The recorded baseline uses the same 256 px sailboat PNG on all three
// machines. A fresh checkout can pass its own shared input for verification.
const args = process.argv.slice(2)
const input = args.at(-1)?.startsWith('--input=') ? args.pop().slice(8) : undefined
const source =
  input === undefined
    ? '92f663b2c0ad55351897a80a9b6bc6bd5e6da34da1106d44245c96097b13c713'
    : digest(read(resolve(input)))
const inputs = {
  generate: {
    prompt: 'A photograph of a red sailboat on a turquoise alpine lake, snowy peaks in sunlight.',
    seed: 821,
    width: 512,
    height: 512,
  },
  depth: { source },
  caption: {
    prompt: 'Describe this picture in one sentence.',
    maxNewTokens: 64,
    source,
    model: ASSIST_MODELS.caption.id,
    revision: ASSIST_MODELS.caption.revision,
  },
  wan: {
    prompt: 'A small red sailboat glides across a sunlit alpine lake, water ripples, the camera pans slowly.',
    negativePrompt: 'blurry, distorted, watermark',
    steps: 30,
    seed: 821,
  },
  ace: {
    prompt: 'Upbeat acoustic folk song with bright guitar, steady hand percussion and warm clear vocals.',
    lyrics: 'Morning light, open skies.',
    steps: 8,
    seed: 821,
  },
}

function read(file) {
  assert.equal(relative(file, realpathSync(file)), '', 'Unexpected symlink at ' + file)
  const info = lstatSync(file)
  assert(info.isFile() && info.size > 0 && info.size <= 12_000_000, 'Invalid evidence file ' + file)
  return readFileSync(file)
}
const json = (file) => JSON.parse(read(file).toString('utf8'))

function visit(r, platform, browser, media = false) {
  assert.equal(r.platform, platform)
  assert.equal(r.browser ?? r.version, browser)
  if (media) {
    assert.equal(r.origin, origin)
    assert.equal(r.build, 'dev-invite')
  } else {
    assert.equal(r.development, origin)
    assert.equal(r.edition, 'invite')
    assert.equal(r.build, undefined)
  }
  assert.equal(r.failure, undefined)
  if (!r.task || media || r.errors !== undefined) assert.deepEqual(r.errors, [])
}

function transfers(r, idle = false) {
  assert.equal(r.unmeasured, 0)
  for (const key of ['heads', 'gets', 'bytes', 'weightGets', 'weightBytes']) {
    assert(Number.isSafeInteger(r[key]) && r[key] >= 0, key)
    if (idle) assert.equal(r[key], 0, key)
  }
  assert(r.weightBytes <= r.bytes && r.weightGets <= r.gets)
}

async function checkChoice(dir, task, mode, r) {
  const warm = mode !== 'cold'
  const cpu = task !== 'generate'
  assert.equal(r.cached, warm)
  assert.match(r.series, /^profile-[a-zA-Z0-9]{6}$/)
  assert.deepEqual(task === 'caption' ? r.captionInput : r.input, inputs[task])
  for (const flag of ['previewVerified', 'saved', 'restored', 'listedAfter']) assert.equal(r[flag], true, flag)
  assert.equal(r.savedChoiceRestored, mode === 'cached' ? true : undefined)
  assert.equal(r.newDraftWithExistingDownload, mode === 'new-cached' ? true : undefined)
  if (!cpu && mode !== 'cached') assert(r.undoRedo)
  transfers(r, warm && cpu)
  if (warm) {
    assert(r.before.caches.includes(cpu ? cacheName(task) : 'bonsai-image-v1'))
    if (!cpu) assert(r.before.databases.includes('bonsai-image-v1'))
    assert.equal(r.weightBytes, 0)
    assert.equal(r.weightGets, 0)
  } else {
    assert.deepEqual(r.before, { caches: [], databases: [] })
    const minimum = { depth: 20_000_000, caption: 200_000_000, generate: 3_000_000_000 }
    assert(r.weightGets > 0 && r.weightBytes > minimum[task])
    if (task === 'caption') {
      const files = Object.keys(ASSIST_MODELS.caption.sha256)
        .filter((file) => file.endsWith('.onnx'))
        .sort()
      assert.deepEqual(r.downloadedWeights, files)
    }
  }
  const bytes = read(join(dir, task === 'caption' ? 'result.txt' : 'result.png'))
  assert.equal(digest(bytes), r.sha256, 'Download hash mismatch')
  if (task === 'caption') {
    assert.equal(bytes.toString('utf8'), r.result.text)
    assert(r.result.text.trim().length > 8 && r.result.text.trim() !== r.captionInput.prompt)
    return
  }
  const size = cpu ? 256 : 512
  const { data, info } = await sharp(bytes, { limitInputPixels: size ** 2 })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })
  assert.equal(bytes.toString('hex', 0, 8), '89504e470d0a1a0a')
  assert.equal(info.width, size)
  assert.equal(info.height, size)
  let min = 255,
    max = 0
  for (let i = 0; i < data.length; i += 4) {
    min = Math.min(min, data[i])
    max = Math.max(max, data[i])
  }
  assert(max - min > 8)
  assert.deepEqual(r.result, { width: size, height: size, range: max - min, pixels: digest(data) })
}

function checkMedia(dir, task, mode, r) {
  assert.equal(r.mode, mode)
  assert.equal(r.modelKey, task)
  assert.equal(r.repo, MEDIA_MODELS[task].id)
  assert.equal(r.revision, MEDIA_MODELS[task].revision)
  assert.equal(r.workflow, workflows[task])
  assert.match(r.series, /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/)
  assert.equal(r.upgradedFrom, undefined)
  validateTransfer(r)
  if (mode === 'blocked') return
  transfers(r)
  assert.equal(r.attempt, 1)
  assert(Number.isSafeInteger(r.external) && r.external >= r.heads + r.gets)
  assert.deepEqual(r.input, inputs[task])
  assert.equal(r.listed, mode !== 'cold')
  assert(mode === 'cached' ? r.savedChoiceRestored : r.freshChoice)
  if (mode === 'cold') {
    assert(r.weightGets >= r.weightFiles.length)
    assert(r.weightBytes > (task === 'wan' ? 5_000_000_000 : 10_000_000_000))
  } else {
    assert.deepEqual(r.weightFiles, [])
    assert(r.before.caches.includes('resource-cache-v1'))
    assert(r.before.databases.includes('safetensors-cache-v1'))
    if (task === 'wan') assert(r.before.databases.includes('gguf-cache-v1'))
  }
  const pre = json(join(dir, 'preflight.json'))
  for (const key of [
    'build',
    'origin',
    'platform',
    'browser',
    'task',
    'workflow',
    'modelKey',
    'repo',
    'revision',
    'series',
    'attempt',
    'mode',
    'before',
    'input',
    'listed',
  ])
    assert.deepEqual(pre[key], r[key], 'Review changed before generation (' + key + ')')
  assert.equal(pre.confirmed, false)
  assert.equal(pre.external, 0)
  assert.deepEqual(pre.errors, [])
  transfers(pre, true)
  const bytes = read(join(dir, 'result.' + mediaCases[task].format))
  validateDownloaded(task, bytes, r.result, r.build)
}

async function verifyHost(root, host) {
  const platform = platforms[host]
  const linux = platform === 'linux'
  const base = resolve(root, host, 'output/dev/invite')
  const invite = json(join(base, 'invite/record.json'))
  const { browser } = invite
  assert.match(browser, /^\d+\.\d+\.\d+\.\d+$/)
  visit(invite, platform, browser)
  assert.equal(invite.origin, origin)
  assert.deepEqual(invite.tasks, Object.values(workflows).sort())
  assert.deepEqual(invite.desktop, ['edit_image', 'multi_image_reference_edit'])
  const device = json(join(base, 'device-check', linux ? 'chrome.json' : 'chrome-compute.json'))
  visit(device, platform, browser)
  assert.equal(device.cpuTools, 7)
  assert.equal(device.compute, !linux)
  assert.equal(device.initial.label, linux ? 'WebGPU unavailable' : 'WebGPU available')
  assert.equal(device.attempts.length, linux ? 0 : 3)
  for (const check of device.attempts) assert.equal(check.label, 'GPU check passed')
  const rows = []
  const series = new Set()
  for (const [task, workflow] of Object.entries(workflows)) {
    const media = task === 'wan' || task === 'ace'
    const blocked = linux && (media || task === 'generate')
    const key = blocked && !media ? 'blocked' : task
    const visits = blocked ? [media ? 'blocked' : 'cold'] : modes
    const runs = []
    for (const mode of visits) {
      const dir = join(base, (media ? 'media-' : 'choose-') + key, mode)
      const r = json(join(dir, 'record.json'))
      visit(r, platform, browser, media)
      assert.equal(r.task, key)
      if (media) checkMedia(dir, task, mode, r)
      if (blocked) {
        transfers(r, true)
        assert.deepEqual(r.before, { caches: [], databases: [], ...(media && { storage: 0 }) })
        assert.match(r.blockedReason, /GPU|adapter|driver|device|browser/i)
        assert(!r.result && !r.confirmed && !r.elapsedMs)
      } else {
        if (!media) await checkChoice(dir, task, mode, r)
        assert(Number.isSafeInteger(r.elapsedMs) && r.elapsedMs > 0)
      }
      runs.push(r)
    }
    const [first] = runs
    const row = { host, platform, browser, task, workflow }
    if (blocked) {
      rows.push({ ...row, blocked: first.blockedReason, weightBytes: [0] })
      continue
    }
    assert(!series.has(first.series), 'A cold test reused another profile')
    series.add(first.series)
    for (const run of runs.slice(1)) {
      assert.equal(run.series, first.series)
      // H.264 container bytes can vary on Metal. Compare the two decoded
      // frame hashes recorded by the review and canvas controls instead.
      if (task === 'wan') assert.deepEqual(run.result.frames, first.result.frames)
      else assert.deepEqual(run.result, first.result)
    }
    const hashes = runs.map((r) => (media ? r.result.sha256 : r.sha256))
    rows.push({
      ...row,
      elapsedMs: runs.map((r) => r.elapsedMs),
      weightBytes: runs.map((r) => r.weightBytes),
      weightGets: runs.map((r) => r.weightGets),
      networkBytes: runs.map((r) => r.bytes),
      heads: runs.map((r) => r.heads),
      identicalFiles: new Set(hashes).size === 1,
    })
  }
  return rows
}

if (import.meta.main) {
  const [root, host, ...extra] = args
  assert(
    root && !extra.length && (!host || Object.hasOwn(platforms, host)),
    'Expected output/dev-full [win|mac|strix] [--input=path/to/input.png]',
  )
  const rows = []
  for (const name of host ? [host] : Object.keys(platforms)) {
    try {
      rows.push(...(await verifyHost(root, name)))
    } catch (cause) {
      throw Error('Failed invite development evidence for ' + name, { cause })
    }
  }
  console.log(JSON.stringify({ development: origin, edition: 'invite', source, modes, rows }, null, 2))
}
