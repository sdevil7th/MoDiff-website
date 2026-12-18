// Offline verification of the dev-recovery.mjs outputs. No profile access.
import assert from 'node:assert/strict'
import { readFileSync, realpathSync, statSync } from 'node:fs'
import { join, resolve, relative } from 'node:path'
import { digest } from './private-origin.mjs'
import { validateTransfer, validateDownloaded, mediaCases } from './media-evidence.mjs'
import { mergeRanges } from './media-recovery.mjs'
import { ASSIST_MODELS, partSize } from '../src/assist/protocol.ts'
import { MEDIA_MODELS } from '../src/media/protocol.ts'
import sharp from 'sharp'

const origin = 'http://127.0.0.1:5174'
const hosts = { win: 'win32', mac: 'darwin', strix: 'linux' }
function read(p) {
  assert.equal(relative(p, realpathSync(p)), '')
  assert(statSync(p).isFile() && statSync(p).size <= 12_000_000)
  return readFileSync(p)
}
const json = (p) => JSON.parse(read(p).toString('utf8'))

export function checkRecovery(task, stopped, resumed) {
  const first = stopped.recovery,
    r = resumed.recovery
  assert(stopped.interruptionVerified && !stopped.result && resumed.result)
  assert.equal(stopped.series, resumed.series)
  assert.equal(r.repeatedBytes, 0)
  assert(r.completedBytes > r.reusedBytes && r.reusedBytes >= first.persistedBytes)
  assert.equal(r.reusedBytes, r.persistedBytes)
  assert(resumed.weightBytes > 0 && r.tensorBytes > 0)
  // Chrome's reported response sizes can include transport overhead.
  // Cross-check them against the exact payload ledger independently of
  // the per-request offsets, which must match without any tolerance.
  const bytes = r.tensorBytes + (r.metadataBytes ?? 0) - (resumed.probes ?? resumed.rangeProbes)
  assert(Number.isSafeInteger(bytes) && bytes > 0)
  assert(resumed.weightBytes >= bytes && resumed.weightBytes - bytes <= Math.ceil(bytes * 0.005))
  if (task === 'depth' || task === 'caption') {
    assert.equal(first.persistedBytes, r.reusedBytes)
    assert.equal(resumed.weightGets, r.responses.length)
    assert.deepEqual(first.saved, r.saved)
    const sizes = new Map()
    for (const part of r.saved) {
      assert.match(part.hash, /^[a-f0-9]{64}$/)
      const offset = sizes.get(part.name) ?? 0
      if (part.offset === -1) {
        assert.equal(offset, 0)
        assert.equal(part.hash, ASSIST_MODELS[task].sha256[part.name])
        assert(!r.responses.some((q) => q.name === part.name))
      } else {
        assert.equal(part.bytes, partSize)
        assert.equal(part.offset, offset)
      }
      sizes.set(part.name, offset + part.bytes)
    }
    const files = Object.keys(ASSIST_MODELS[task].sha256)
      .filter((f) => f.endsWith('.onnx'))
      .sort()
    assert.deepEqual(
      [...r.responses.map((q) => q.name), ...r.saved.filter((p) => p.offset === -1).map((p) => p.name)].sort(),
      files,
    )
    let partial = false
    for (const q of r.responses) {
      const start = sizes.get(q.name) ?? 0
      assert.equal(q.range, start ? 'bytes=' + start + '-' : undefined)
      assert.equal(q.status, start ? 206 : 200)
      if (start) partial = true
      if (q.contentRange) assert(q.contentRange.startsWith('bytes ' + start + '-'))
    }
    assert(partial)
    assert.equal(
      [...sizes.values()].reduce((a, b) => a + b, 0),
      r.reusedBytes,
    )
    assert.equal(r.completedBytes - r.reusedBytes, r.tensorBytes)
  } else {
    assert(first.blockedRequests > 0 && first.persistedBytes >= 320_000_000)
    assert.equal(r.blockedRequests, 0)
    assert.equal(r.ranges.length, resumed.weightGets + (resumed.probes ?? resumed.rangeProbes))
    const saved = mergeRanges(first.chunks)
    const received = mergeRanges(first.ranges)
    assert.equal(
      saved.reduce((sum, [, a, b]) => sum + b - a, 0),
      first.persistedBytes,
    )
    for (const [i, a, b] of saved)
      assert(
        received.some(([j, x, y]) => i === j && x <= a && y >= b),
        'Unaccounted saved range',
      )
    for (const [file, a, b, sha] of first.chunks) {
      assert.match(sha, /^[0-9a-f]{64}$/)
      assert(r.chunks.some(([i, x, y, h]) => file === i && x === a && y === b && h === sha))
    }
    const retained = mergeRanges(r.chunks)
    assert.equal(
      retained.reduce((sum, [, a, b]) => sum + b - a, 0),
      r.reusedBytes,
    )
    for (const [i, a, b] of mergeRanges(r.ranges))
      assert(!retained.some(([j, x, y]) => i === j && a < y && b > x), 'Re-fetched a saved range')
    assert.equal(
      r.ranges.reduce((sum, [, a, b]) => sum + b - a, 0),
      r.tensorBytes + r.metadataBytes,
    )
  }
  return r
}

async function verify(root, host) {
  const base = resolve(root, host, 'output/dev/invite')
  const invite = json(join(base, 'invite/record.json'))
  const linux = host === 'strix'
  assert.equal(invite.origin, origin)
  assert.equal(invite.edition, 'invite')
  assert.equal(invite.platform, hosts[host])
  assert.deepEqual(invite.errors, [])
  const rows = []
  for (const task of ['depth', 'caption', 'generate', 'wan', 'ace']) {
    const media = task === 'wan' || task === 'ace'
    const blocked = linux && task !== 'depth' && task !== 'caption'
    const folder = join(base, (media ? 'media-' : 'choose-') + (blocked && !media ? 'blocked' : task))
    const modes = blocked ? [media ? 'blocked' : 'cold'] : ['interrupt', 'resume', 'cached']
    const records = []
    for (const mode of modes) {
      const dir = join(folder, mode)
      const r = json(join(dir, 'record.json'))
      assert.equal(r.task, blocked && !media ? 'blocked' : task)
      assert.equal(r.origin ?? r.development, origin)
      assert.equal(r.platform, hosts[host])
      assert.match(r.browser, /^\d+\.\d+\.\d+\.\d+$/)
      assert.equal(r.unmeasured, 0)
      if (media) {
        assert.equal(r.build, 'dev-invite')
        assert.equal(r.mode, mode)
        assert.equal(r.revision, MEDIA_MODELS[task].revision)
        assert.deepEqual(r.errors, [])
        if (mode !== 'interrupt') validateTransfer(r)
      } else assert.equal(r.edition, 'invite')
      if (mode === 'interrupt' || blocked) {
        assert.deepEqual(r.before.caches, [])
        assert.deepEqual(r.before.databases, [])
        assert(!r.result)
        if (blocked) {
          assert.equal(r.heads + r.gets + r.weightBytes, 0)
          assert.match(r.blockedReason, /GPU|adapter|browser/)
        }
      } else {
        assert(r.before.caches.length > 0 && r.saved && r.restored && r.listedAfter && r.elapsedMs > 0)
        assert.deepEqual(r.input ?? r.captionInput, records[0].input ?? records[0].captionInput)
        assert.equal(r.series, records[0].series)
        if (mode === 'cached') {
          assert.equal(r.weightGets + r.weightBytes, 0)
          assert(r.savedChoiceRestored)
        }
        const file = read(
          join(dir, 'result.' + (media ? mediaCases[task].format : task === 'caption' ? 'txt' : 'png')),
        )
        if (media) validateDownloaded(task, file, r.result, r.build)
        else {
          assert.equal(digest(file), r.sha256)
          assert(r.previewVerified)
          if (task === 'caption') assert.equal(file.toString('utf8'), r.result.text)
          else {
            const size = task === 'depth' ? 256 : 512
            const { data, info } = await sharp(file, { limitInputPixels: size * size })
              .ensureAlpha()
              .raw()
              .toBuffer({ resolveWithObject: true })
            assert(info.width === size && info.height === size && r.result.range > 8)
            assert.equal(digest(data), r.result.pixels)
          }
        }
      }
      records.push(r)
    }
    const [stop, resume, cached] = records
    if (blocked) {
      rows.push({ host, task, blocked: stop.blockedReason })
      continue
    }
    const r = checkRecovery(task, stop, resume)
    if (task === 'wan') assert.deepEqual(cached.result.frames, resume.result.frames)
    else assert.deepEqual(cached.result, resume.result)
    rows.push({
      host,
      task,
      browser: records.map((x) => x.browser),
      savedBytes: stop.recovery.persistedBytes,
      reusedBytes: r.reusedBytes,
      repeatedBytes: r.repeatedBytes,
      completedBytes: r.completedBytes,
      requestedTensorBytes: r.tensorBytes,
      metadataBytes: r.metadataBytes ?? 0,
      cachedWeightBytes: cached.weightBytes,
      resumeMs: resume.elapsedMs,
      cachedMs: cached.elapsedMs,
    })
  }
  return rows
}
if (import.meta.main) {
  const [root, only, ...rest] = process.argv.slice(2)
  assert(root && !rest.length && (!only || Object.hasOwn(hosts, only)))
  const rows = []
  for (const h of only ? [only] : Object.keys(hosts)) rows.push(...(await verify(root, h)))
  console.log(JSON.stringify({ origin, rows }, null, 2))
}
