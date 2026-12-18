// node tests/media-evidence.mjs output/<release> wan ace [qwen multi]
// Append --beta7 to independently check the previous release and its original video preset.
// node tests/media-evidence.mjs output/studio-beta7 --ace-failure (diagnosis only)
// Review the actual downloaded files against the decoded control and preview.
// Never open the browser profiles or trust a successful filename alone.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { digest } from './private-origin.mjs'
import { browserOptions, buildId } from './browser-options.mjs'
import { MEDIA_MODELS, mediaResources } from '../src/media/protocol.ts'

export const beta7Build = '2ff52f4ac4c95f999a1e0df8878565f57c55712bf13c5b311bc01218e254be0e'
export const beta8Build = 'b7d3f1690132c950e6f39f715d22beedeba05f525fa7a6b21c1a879644d3599b'
export const betaOrigin = 'https://modiff-web-beta.jovialkayak512.chatgpt.site'
export const inviteOrigin = 'https://modiff-web-invite.jovialkayak512.chatgpt.site'

export const mediaCases = {
  wan: { workflow: 'text_to_video', title: 'Text to video', format: 'mp4' },
  ace: { workflow: 'text_to_audio', title: 'Text to audio', format: 'wav' },
  qwen: { workflow: 'edit_image', title: 'Image edit', format: 'png' },
  multi: { workflow: 'multi_image_reference_edit', title: 'Edit with image references', format: 'png' },
}

// The reviewed exporter writes a single, non-fragmented AVC track with
// 32-bit box sizes. Keep this check specific to that contract.
function box(data, type) {
  for (let i = 0; i < data.length;) {
    const length = data.readUInt32BE(i)
    assert(length >= 8 && length <= data.length - i, 'Malformed MP4 box')
    if (data.toString('ascii', i + 4, i + 8) === type) return data.subarray(i + 8, i + length)
    i += length
  }
  assert.fail('Missing MP4 box ' + type)
}

function validateVideo(bytes, result, build) {
  const [width, height, frames] = build === beta7Build ? [256, 144, 9] : [512, 288, 17]
  assert.equal(result.width, width)
  assert.equal(result.height, height)
  assert(Math.abs(result.duration - frames / 16) <= 0.002)
  assert.equal(result.frames.length, 2)
  for (const frame of result.frames) assert(frame.range > 8 && /^[a-f0-9]{64}$/.test(frame.pixels))
  assert.notEqual(result.frames[0].pixels, result.frames[1].pixels, 'Static video')
  box(bytes, 'ftyp')
  const track = box(box(box(bytes, 'moov'), 'trak'), 'mdia')
  const mdhd = box(track, 'mdhd')
  const table = box(box(track, 'minf'), 'stbl')
  const timing = box(table, 'stts')
  const sizes = box(table, 'stsz')
  const sample = box(table, 'stsd')
  assert.equal(sample.toString('ascii', 12, 16), 'avc1')
  assert.equal(sample.readUInt16BE(40), width)
  assert.equal(sample.readUInt16BE(42), height)
  assert.equal(mdhd[0], 0)
  assert.equal(mdhd.readUInt32BE(16) / mdhd.readUInt32BE(12), frames / 16)
  assert.equal(timing.readUInt32BE(4), 1)
  assert.equal(timing.readUInt32BE(8), frames)
  assert.equal(mdhd.readUInt32BE(12) / timing.readUInt32BE(12), 16)
  assert.equal(sizes.readUInt32BE(4), 0)
  assert.equal(sizes.readUInt32BE(8), frames)
  let total = 0
  for (let i = 0; i < frames; ++i) {
    const size = sizes.readUInt32BE(12 + 4 * i)
    assert(size > 0)
    total += size
  }
  assert.equal(total, box(bytes, 'mdat').length)
}

function validateAudio(bytes, result) {
  assert.equal(bytes.toString('ascii', 0, 4), 'RIFF')
  assert.equal(bytes.readUInt32LE(4), bytes.length - 8)
  assert.equal(bytes.toString('ascii', 8, 16), 'WAVEfmt ')
  assert.equal(bytes.readUInt16LE(20), 3)
  assert.equal(bytes.readUInt16LE(22), 2)
  assert.equal(bytes.readUInt32LE(24), 48000)
  assert.equal(bytes.readUInt16LE(34), 32)
  assert.equal(bytes.toString('ascii', 36, 40), 'data')
  assert.equal(bytes.readUInt32LE(40), bytes.length - 44)
  assert.equal(result.channels, 2)
  assert.equal(result.sampleRate, 48000)
  assert.equal(result.samples * 8, bytes.length - 44)
  assert(Math.abs(result.duration - 5) <= 0.1)
  assert(Math.abs(result.duration - result.samples / 48000) <= 1 / 48000)
  assert.equal(result.rms.length, 2)
  for (const value of result.rms) assert(Number.isFinite(value) && value > 0.00001, 'Empty audio channel')
  const sums = [0, 0]
  for (let offset = 44; offset < bytes.length; offset += 8) {
    sums[0] += bytes.readFloatLE(offset) ** 2
    sums[1] += bytes.readFloatLE(offset + 4) ** 2
  }
  for (const [channel, sum] of sums.entries()) {
    assert(Number.isFinite(sum), 'Non-finite audio')
    assert(Math.abs(Math.sqrt(sum / result.samples) - result.rms[channel]) < 1e-10)
  }
}

export function validateDownloaded(key, bytes, result, build) {
  assert.equal(digest(bytes), result.sha256, 'Download differs from rendered media')
  if (key === 'wan') return validateVideo(bytes, result, build)
  if (key === 'ace') return validateAudio(bytes, result)
  assert.equal(bytes.toString('hex', 0, 8), '89504e470d0a1a0a')
  assert.equal(bytes.readUInt32BE(16), 512)
  assert.equal(bytes.readUInt32BE(20), 512)
  assert.equal(result.width, 512)
  assert.equal(result.height, 512)
  assert(result.range > 8 && /^[a-f0-9]{64}$/.test(result.pixels))
}

// Beta.7's failing saved music restart fetched these exact ranges for the fixed
// prompt/lyrics. Only four rows can recur before concurrent reads are cached.
export function aceRepairBudget() {
  const reads = new Map([
    ['1:bytes=809599576-811519575', 1],
    ['3:bytes=3162063944-3164030023', 1],
    ['3:bytes=3164030024-3164030151', 1],
    ['3:bytes=3164030152-3164685511', 1],
  ])
  for (const start of [
    37488, 55920, 57968, 60016, 74352, 84592, 438896, 483952, 582256, 588400, 604784, 647792, 694896, 815728,
    830064, 950896, 957040, 1307248, 2949744, 2996848, 3244656, 3693168, 4571760, 4633200, 4792944, 5483120,
    5761648, 6257264, 6382192, 6419056, 9622128, 11281008, 12755568, 13316720, 14152304, 14187120, 15800944,
    16601712, 16837232, 20320880, 21250672, 29624944, 32705136, 34820720, 45554288, 49226352, 57246320, 59529840,
    77038192, 85502576, 90280560, 94438000, 100985456, 112599664, 171551344, 172769904, 200172144, 310598256,
  ]) {
    assert.equal(start % 2048, 624)
    reads.set('0:bytes=' + start + '-' + (start + 2047), [37488, 55920, 438896, 310598256].includes(start) ? 2 : 1)
  }
  assert.equal(reads.size, 62)
  return reads
}

export function takeAceRange(reads, index, range) {
  const key = index + ':' + range
  const left = reads.get(key)
  if (!left) return false
  reads.set(key, left - 1)
  return true
}

function checkAceReads(r, failed) {
  const { weights } = mediaResources('ace')
  assert.equal(r.task, 'ace')
  assert.equal(r.modelKey, 'ace')
  assert.deepEqual(r.weightFiles, [weights[0], weights[1], weights[3]].sort())
  assert(r.weightBytes >= 4_650_000 && r.weightBytes <= 4_850_000)
  assert.equal(r.probes, 0)
  assert(r.weightGets >= (failed ? 66 : 62) && r.weightGets <= 66)
  // Windows beta.7 predated range logging. That exception cannot apply to
  // a repair, or to the diagnosed macOS failure where a trace exists.
  if (failed && r.platform === 'win32' && r.ranges === undefined) return
  assert.equal(r.ranges.length, r.weightGets)
  const budget = aceRepairBudget()
  const seen = new Set()
  let measured = 0
  for (const [index, range, bytes] of r.ranges) {
    assert(Number.isInteger(index) && typeof range === 'string' && takeAceRange(budget, index, range))
    seen.add(index + ':' + range)
    const [start, end] = range.slice(6).split('-').map(Number)
    // Chrome's transfer measurement includes variable HTTP framing.
    assert(Number.isSafeInteger(bytes) && bytes >= end - start + 1 && bytes <= end - start + 1 + 8192)
    measured += bytes
  }
  assert.equal(seen.size, budget.size, 'Missing ACE repair range')
  assert.equal(measured, r.weightBytes)
}

export function validateTransfer(record) {
  const { mode, modelKey, weightBytes, weightGets, weightFiles } = record
  assert.equal(record.unmeasured, 0)
  assert.deepEqual(record.errors, [])
  if (mode === 'blocked') {
    assert(record.blockedReason && !record.confirmed)
    assert.equal(record.external, 0)
    return
  }
  assert(record.confirmed && record.elapsedMs > 0)
  if (modelKey === 'qwen') assert(record.researchConfirmed)
  if (record.task === 'multi') assert(record.checkedOrder)
  if (mode === 'cold') {
    assert.deepEqual(record.before, { caches: [], databases: [], storage: 0 })
    assert(!record.listed)
    assert(weightBytes > 100_000_000, 'Cold weight download missing')
    assert.deepEqual(weightFiles, [...mediaResources(modelKey).weights].sort())
  } else if (mode === 'repair') {
    assert.equal(record.upgradedFrom?.failedRestart?.mode, 'cached')
    assert.equal(record.listed, false)
    assert.equal(record.inventoryStatus, 'Partial download')
    assert(record.freshChoice && record.before.caches.includes('resource-cache-v1'))
    assert(record.before.databases.includes('safetensors-cache-v1'))
    checkAceReads(record, false)
  } else if (mode !== 'resume') {
    assert(record.listed && record.before.caches.length && record.before.databases.length)
    if (mode === 'shared') {
      // The second edit prompt can require additional sparse text embedding rows.
      assert.equal(record.task, 'multi')
      assert.equal(weightBytes, record.textEncoderBytes, 'Unexpected weights beyond text embeddings')
      // These two short, fixed prompts differ by only a few tokens. Allow
      // sparse rows, never a second full language encoder or a large shard.
      assert(weightBytes < 8 * 1024 * 1024, 'Unexpectedly large text embedding transfer')
    } else {
      assert.equal(weightBytes, 0, 'Model weights downloaded on restart')
      assert.equal(weightGets, 0)
    }
    if (mode === 'cached') assert(record.savedChoiceRestored)
    else assert(record.freshChoice)
  }
  assert(record.saved && record.restored && record.listedAfter)
}

// Validate the original three receipts and downloads just as strictly when a
// later release borrows their cache. Never infer a pass from last-profile.json.
const json = (file) => JSON.parse(readFileSync(file, 'utf8'))
// Studio compares a downloaded PNG to its on-screen result using getImageData.
// Near-opaque edge pixels have to round-trip through premultiplied alpha.
// A straight-alpha decoder alone cannot reproduce that hash on both GPUs.
const checkedPNGs = new Set()
async function checkCanvas(bytes, receipt) {
  const { platform, result } = receipt
  const key = [platform, result.sha256, result.pixels].join(':')
  if (checkedPNGs.has(key)) return
  if (platform === process.platform) {
    // Replay the actual file in a clean, disconnected browser on its native OS.
    const { chromium } = await import('playwright')
    const browser = await chromium.launch(browserOptions())
    try {
      const page = await browser.newPage({ offline: true, serviceWorkers: 'block' })
      const rgba = await page.evaluate(async (png) => {
        const image = await createImageBitmap(new Blob([Uint8Array.fromBase64(png)], { type: 'image/png' }))
        const canvas = document.createElement('canvas')
        canvas.width = image.width
        canvas.height = image.height
        const ctx = canvas.getContext('2d')
        ctx.drawImage(image, 0, 0)
        image.close()
        return new Uint8Array(ctx.getImageData(0, 0, canvas.width, canvas.height).data.buffer).toBase64()
      }, bytes.toString('base64'))
      assert.equal(digest(Buffer.from(rgba, 'base64')), result.pixels)
    } finally {
      await browser.close()
    }
  } else {
    // The centralized Windows verifier also checks the Mac's Metal readback.
    assert.equal(platform, 'darwin', 'Verify Windows readback on Windows')
    const sharp = (await import('sharp')).default
    const pixels = await sharp(bytes).ensureAlpha().raw().toBuffer()
    for (let i = 0; i < pixels.length; i += 4) {
      const alpha = pixels[i + 3]
      if (alpha === 255) continue
      for (let c = i; c < i + 3; ++c)
        pixels[c] = alpha ? Math.round((Math.round((pixels[c] * alpha) / 255) * 255) / alpha) : 0
    }
    assert.equal(digest(pixels), result.pixels)
  }
  checkedPNGs.add(key)
}
function receiptReader(base, task, platform, build) {
  assert(Object.hasOwn(mediaCases, task))
  const { format, workflow } = mediaCases[task]
  const modelKey = task === 'multi' ? 'qwen' : task
  const model = MEDIA_MODELS[modelKey]
  const path = (mode) => join(base, 'media-' + task, 'private', mode)
  const check = async (mode, failed = false) => {
    const r = json(join(path(mode), failed ? 'failure.json' : 'record.json'))
    const auth = json(join(base, 'private', 'media-' + task + '-' + mode + '.json'))
    assert.match(r.origin, /^https:\/\/[a-z0-9.-]+\.chatgpt\.site$/)
    if (build === beta7Build || mode === 'upgrade' || mode === 'repair') assert.equal(r.origin, betaOrigin)
    for (const entry of [r, auth]) {
      assert.equal(entry.origin, r.origin)
      assert.equal(entry.platform, platform)
      assert.equal(entry.build, build)
      assert.deepEqual(entry.errors, [])
    }
    assert.equal(auth.name, 'media-' + task + '-' + mode)
    assert(auth.before.secure && auth.after.secure && !auth.unmeasured)
    assert.equal(auth.downloaded, r.bytes)
    assert.equal(r.mode, mode)
    assert.equal(r.task, task)
    assert.equal(r.workflow, workflow)
    assert.equal(r.modelKey, modelKey)
    assert.equal(r.repo, model.id)
    assert.equal(r.revision, model.revision)
    assert.match(r.series, /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/)
    assert.match(r.browser, /^\d+\.\d+\.\d+\.\d+$/)
    if (failed) {
      // Failure evidence only. Never run this path when qualifying a release.
      assert.equal(build, beta7Build)
      assert.equal(mode, 'cached')
      assert.equal(task, 'ace')
      assert(!existsSync(join(path(mode), 'record.json')), 'Ambiguous ACE restart evidence')
      assert.equal(r.unmeasured, 0)
      assert.equal(auth.requests, r.external)
      assert.equal(r.bytes, r.weightBytes)
      assert.equal(r.gets, r.weightGets)
      assert(r.listed && r.confirmed && r.savedChoiceRestored && r.elapsedMs > 0)
      assert(r.saved && r.restored && r.listedAfter)
      assert(r.before.caches.includes('resource-cache-v1') && r.before.databases.includes('safetensors-cache-v1'))
      checkAceReads(r, true)
    } else validateTransfer(r)
    if (mode === 'blocked') {
      assert.equal(auth.requests, 0)
      return r
    }
    if (build !== beta7Build) assert.equal(r.input.steps, task === 'wan' ? 30 : 8)
    const bytes = readFileSync(join(path(mode), 'result.' + format))
    validateDownloaded(task, bytes, r.result, build)
    if (format === 'png') await checkCanvas(bytes, r)
    return r
  }
  return { path, check }
}

export async function readSeries(base, task, platform, build) {
  const { path, check } = receiptReader(base, task, platform, build)
  if (platform === 'linux') return [await check('blocked')]
  const saved = await check('cached')
  const fresh = await check('new-cached')
  const candidates = ['cold', 'resume']
  if (task === 'multi') candidates.push('shared')
  if (build !== beta7Build) candidates.push('upgrade')
  if (build !== beta7Build && task === 'ace') candidates.push('repair')
  const matches = candidates.filter((mode) => {
    const file = join(path(mode), 'record.json')
    return existsSync(file) && json(file).series === saved.series
  })
  assert.equal(matches.length, 1, 'Expected one matching initial receipt for ' + platform + ' ' + task)
  const first = await check(matches[0])
  for (const r of [saved, fresh]) {
    assert.equal(r.series, first.series)
    assert.equal(r.origin, first.origin)
    assert.equal(r.browser, first.browser)
    assert.deepEqual(r.input, first.input)
    assert.deepEqual(r.upgradedFrom, first.upgradedFrom)
  }
  if (!['upgrade', 'repair'].includes(first.mode)) assert.equal(first.upgradedFrom, undefined)
  return [first, saved, fresh]
}

export async function beta7Source(base, task, platform) {
  assert(['darwin', 'win32'].includes(platform))
  const [prior] = await readSeries(base, task, platform, beta7Build)
  return { build: beta7Build, series: prior.series, initial: prior.mode, browser: prior.browser }
}

export async function beta7AceFailure(base, platform) {
  assert(['darwin', 'win32'].includes(platform))
  const { check } = receiptReader(base, 'ace', platform, beta7Build)
  const cold = await check('cold')
  assert(cold.freshChoice && cold.weightBytes > 10_000_000_000)
  const failed = await check('cached', true)
  assert.equal(failed.series, cold.series)
  assert.equal(failed.browser, cold.browser)
  assert.equal(failed.attempt, cold.attempt)
  assert.deepEqual(failed.input, cold.input)
  const { mode, weightGets, weightBytes } = failed
  return {
    build: beta7Build,
    series: cold.series,
    initial: 'cold',
    browser: cold.browser,
    failedRestart: { mode, weightGets, weightBytes, sha256: failed.result.sha256, input: failed.input },
  }
}

// ACE never passed the beta.7 restart test. Only reuse its dedicated profile
// after proving that beta.8 repaired it and both subsequent restarts passed.
export async function upgradedProfile(source, repaired, task, platform) {
  if (task !== 'ace') return beta7Source(source, task, platform)
  const failed = await beta7AceFailure(source, platform)
  const [repair] = await readSeries(repaired, 'ace', platform, beta8Build)
  assert.equal(repair.mode, 'repair')
  assert.equal(repair.browser, failed.browser)
  assert.deepEqual(repair.upgradedFrom, failed)
  assert.deepEqual(repair.input, { ...failed.failedRestart.input, steps: 8 })
  return { ...failed, repairedBy: { build: beta8Build, series: repair.series } }
}

async function verify(dir, tasks, build, upgradesOnly = false) {
  const invite = build !== beta7Build && (await import('./built-edition.mjs')).isInvite
  if (invite) {
    assert(!upgradesOnly)
    assert(tasks.every((task) => task === 'wan' || task === 'ace'))
  }
  const results = []
  let origin
  for (const task of tasks) {
    let input
    for (const [host, platform] of Object.entries({ win: 'win32', mac: 'darwin', strix: 'linux' })) {
      const output = join(dir, host, 'output')
      const runs =
        upgradesOnly && platform !== 'linux'
          ? [await receiptReader(output, task, platform, build).check('upgrade')]
          : await readSeries(output, task, platform, build)
      const [first] = runs
      origin ??= first.origin
      assert.equal(first.origin, origin)
      if (invite) assert.equal(origin, inviteOrigin)
      if (host === 'strix') {
        results.push({ host, task, blocked: first.blockedReason, requests: 0 })
        continue
      }
      input ??= first.input
      assert.deepEqual(first.input, input)
      if (['upgrade', 'repair'].includes(first.mode)) {
        const base = join(dir, '..', 'studio-beta7', host, 'output')
        const repaired = join(dir, '..', 'studio-beta8', host, 'output')
        const prior =
          first.mode === 'repair'
            ? await beta7AceFailure(base, platform)
            : await upgradedProfile(base, repaired, task, platform)
        assert.deepEqual(first.upgradedFrom, prior)
        assert.equal(first.browser, prior.browser)
        assert.notEqual(first.series, prior.series)
        if (first.mode === 'repair') assert.deepEqual(first.input, { ...prior.failedRestart.input, steps: 8 })
      }
      results.push({
        host,
        task,
        firstMode: first.mode,
        upgradedFrom: first.upgradedFrom,
        elapsedMs: runs.map((r) => r.elapsedMs),
        weightBytes: runs.map((r) => r.weightBytes),
        textEncoderBytes: runs.map((r) => r.textEncoderBytes),
        heads: runs.map((r) => r.heads),
        identicalFiles: runs.length > 1 ? runs.every((r) => r.result.sha256 === first.result.sha256) : undefined,
      })
    }
  }
  console.log(JSON.stringify({ origin, build, results }, null, 2))
}

if (import.meta.main) {
  const [, , dir, ...args] = process.argv
  assert(dir, 'Supply a QA directory with win, mac and strix subdirectories')
  if (args.includes('--ace-failure')) {
    assert.deepEqual(args, ['--ace-failure'])
    for (const [host, platform] of Object.entries({ win: 'win32', mac: 'darwin' })) {
      const prior = await beta7AceFailure(join(dir, host, 'output'), platform)
      console.log(
        host,
        'beta.7 ACE saved restart FAILED',
        prior.failedRestart.weightGets,
        prior.failedRestart.weightBytes,
      )
    }
  } else if (args.includes('--upgrades-only')) {
    assert.deepEqual(args, ['--upgrades-only'])
    await verify(dir, Object.keys(mediaCases), buildId(), true)
  } else {
    const tasks = args.filter((arg) => arg !== '--beta7')
    await verify(dir, tasks.length ? tasks : ['wan', 'ace'], args.includes('--beta7') ? beta7Build : buildId())
  }
}
