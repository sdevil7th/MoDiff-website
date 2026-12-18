// Compare independent QA receipts and downloaded results against the exact site build.
// Never reads the test profiles, sign-in state or browser credentials.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import sharp from 'sharp'
import { digest } from './private-origin.mjs'
import { audit } from '../scripts/release.mjs'
import { ASSIST_MODELS, cacheName } from '../src/assist/protocol.ts'
import { beta8Build, betaOrigin, inviteOrigin } from './media-evidence.mjs'

const dir = process.argv[2]
assert(dir, 'Supply a QA directory with win, mac and strix subdirectories')
const upgradesOnly = process.argv[3] === '--upgrades-only'
assert.deepEqual(process.argv.slice(3), upgradesOnly ? ['--upgrades-only'] : [])
const { build, edition, files } = audit()
let origin
let captionSource
const results = []
for (const [host, platform] of Object.entries({ win: 'win32', mac: 'darwin', strix: 'linux' })) {
  const base = join(dir, host, 'output')
  const receipt = (path) => {
    const data = JSON.parse(readFileSync(join(base, path + '.json'), 'utf8'))
    assert.equal(data.build, build, path)
    if (data.platform) assert.equal(data.platform, platform, path)
    if (data.errors) assert.deepEqual(data.errors, [], path)
    if (data.origin) {
      origin ??= data.origin
      assert.equal(data.origin, origin, path)
    }
    return data
  }
  const qa = (path) => receipt('private/' + path)
  const p = qa('preflight')
  assert.equal(p.results.length, files.length)
  assert.equal(new Set(p.results.map((r) => r.path)).size, files.length)
  assert(p.results.every((r) => r.status === 200 && r.anonymous === 401 && r.match && r.rawMatch))
  assert(p.authorizedAliasesVerified && p.loginPagesVerified && p.missing === 404)
  assert.deepEqual(p.headerMismatches, {})
  const guest = qa('guest')
  assert(guest.denied.includes('/studio/nodes.bin'))
  const framing = qa('framing-result')
  assert(framing.sameOriginStudio && framing.blocked.includes('/studio/'))
  assert.equal(qa('studio').requests, 0)
  if (edition === 'invite') {
    assert.equal(origin, inviteOrigin, 'Use the separate invite origin for invite tests')
    const invite = qa('invite-result')
    assert.equal(invite.browser, guest.browser)
    assert.deepEqual(invite.tasks, ['depth_estimation', 'image_to_text', 'text_to_audio', 'text_to_image', 'text_to_video'])
    assert.deepEqual(invite.desktop, ['edit_image', 'multi_image_reference_edit'])
    assert.equal(qa('invite').requests, 0)
    const direct = qa('invite-worker-result')
    assert.deepEqual(direct.tasks, invite.desktop)
    assert.equal(direct.browser, guest.browser)
    assert.equal(qa('invite-worker').requests, 0)
    assert.equal(direct.sha256, files.find((f) => f.path.startsWith('assets/media.worker-')).sha256)
  }
  if (upgradesOnly) assert.equal(origin, betaOrigin)
  else {
    const shared = qa('shared-result')
    assert(shared.identicalOutput && shared.removalReflected && shared.previewRetained && shared.checked > 10)
    assert(qa('studio-shared').downloaded > 20000000)
  }
  const device = receipt('device-check/' + (host === 'strix' ? 'chrome' : 'chrome-compute'))
  if (host === 'strix') {
    assert(!device.compute && !device.attempts.length && device.initial.label === 'WebGPU unavailable')
    assert.equal(qa('choose-blocked').requests, 0)
    assert.equal(receipt('choose-blocked/private/cold/record').bytes, 0)
  } else
    assert(
      device.compute && device.attempts.length && device.attempts.every((r) => r.label === 'GPU check passed'),
    )
  for (const task of host === 'strix' ? ['depth', 'caption'] : ['depth', 'caption', 'generate']) {
    const caption = task === 'caption'
    const run = async (key, mode) => {
      const path = 'choose-' + key + '/private/' + mode + '/'
      const report = receipt(path + 'record')
      const warm = mode === 'cached' || mode === 'new-cached'
      const access = qa('choose-' + key + (mode !== 'cold' ? '-' + mode : ''))
      assert.equal(report.task, task)
      assert.equal(report.browser, guest.browser)
      assert.equal(report.cached, warm)
      assert.equal(report.unmeasured, 0)
      assert.deepEqual(access.errors, [])
      const downloaded = readFileSync(join(base, path + (caption ? 'result.txt' : 'result.png')))
      assert.equal(digest(downloaded), report.sha256)
      if (caption) {
        const model = ASSIST_MODELS.caption
        const input = report.captionInput
        captionSource ??= input.source
        assert.match(captionSource, /^[0-9a-f]{64}$/)
        assert.deepEqual(input, {
          prompt: 'Describe this picture in one sentence.',
          maxNewTokens: 64,
          source: captionSource,
          model: model.id,
          revision: model.revision,
        })
        assert.equal(downloaded.toString('utf8'), report.result.text, path + 'download differs from canvas')
        assert(report.result.text.trim().length > 8 && report.result.text.trim() !== input.prompt)
        assert(access.after.caches.includes(cacheName(task)))
        if (!warm) {
          const weights = Object.keys(model.sha256)
            .filter((file) => file.endsWith('.onnx'))
            .sort()
          assert.deepEqual(report.downloadedWeights, weights)
        }
      } else {
        const size = task === 'depth' ? 256 : 512
        assert(report.result.width === size && report.result.height === size && report.result.range > 8)
        const { data, info } = await sharp(downloaded).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
        assert.equal(info.width, size)
        assert.equal(info.height, size)
        assert.equal(digest(data), report.result.pixels, path + 'download differs from canvas')
      }
      if (warm) {
        if (mode === 'cached') assert(report.savedChoiceRestored)
        else {
          assert(report.newDraftWithExistingDownload)
          if (task === 'generate') assert(report.undoRedo)
        }
        assert(access.before.caches.length > 0)
        assert.equal(report.weightBytes, 0)
        assert.equal(report.weightGets, 0)
        if (task !== 'generate') {
          assert(access.before.caches.includes(cacheName(task)))
          assert.equal(access.requests, 0)
        }
      } else if (mode === 'resume') {
        const interrupted = receipt('choose-generate/private/cold/failure')
        assert.equal(task, 'generate')
        assert.deepEqual(qa('choose-generate').before, { secure: true, caches: [], databases: [], storage: 0 })
        assert(access.before.databases.includes('bonsai-image-v1'))
        assert.equal(interrupted.weightBytes, report.interruptedWeightBytes)
        assert(interrupted.weightBytes > 0 && !interrupted.unmeasured && !interrupted.result)
        assert(report.weightBytes > 0 && report.weightBytes < 3_000_000_000 && report.undoRedo)
        assert(interrupted.weightBytes + report.weightBytes > 3_000_000_000)
      } else {
        assert.deepEqual(access.before, { secure: true, caches: [], databases: [], storage: 0 })
        assert(report.weightBytes > (task === 'depth' ? 20_000_000 : caption ? 200_000_000 : 3_000_000_000))
        if (task === 'generate') assert(report.undoRedo)
      }
      return report
    }
    if (upgradesOnly) {
      const current = await run(task, 'new-cached')
      assert.equal(current.upgradedFrom, beta8Build)
      const old = join(dir, '..', 'studio-beta8', host, 'output', 'choose-' + task, 'private', 'new-cached')
      const previous = JSON.parse(readFileSync(join(old, 'record.json'), 'utf8'))
      assert.equal(previous.build, beta8Build)
      assert.notEqual(current.build, previous.build)
      assert.equal(current.browser, previous.browser)
      assert.deepEqual(current.result, previous.result)
      const entry = { host, task, upgradeMs: current.elapsedMs, weightBytes: current.weightBytes }
      if (task === 'depth') {
        const cold = await run(task, 'cold')
        const saved = await run(task, 'cached')
        assert.deepEqual(cold.result, current.result)
        assert.deepEqual(saved.result, current.result)
        entry.coldMs = cold.elapsedMs
        entry.coldWeightBytes = cold.weightBytes
        entry.warmMs = saved.elapsedMs
      }
      results.push(entry)
      continue
    }
    const resumed = task === 'generate' && existsSync(join(base, 'choose-generate/private/resume/record.json'))
    if (resumed) assert(!existsSync(join(base, 'choose-generate/private/cold/record.json')))
    const cold = await run(task, resumed ? 'resume' : 'cold'),
      warm = await run(task, 'cached'),
      fresh = await run(task, 'new-cached')
    const value = caption ? 'text' : 'pixels'
    for (const result of [warm, fresh])
      assert.equal(cold.result[value], result.result[value], host + ' ' + task + ' ' + value)
    if (task !== 'generate') {
      const retry = await run(caption ? 'caption-stop' : 'stop', 'cold')
      assert(retry.stoppedBeforeRetry)
      assert.equal(retry.result[value], cold.result[value])
    }
    results.push({
      host,
      task,
      ...(resumed
        ? { firstMode: 'resume', resumeMs: cold.elapsedMs, interruptedWeightBytes: cold.interruptedWeightBytes }
        : { coldMs: cold.elapsedMs }),
      warmMs: warm.elapsedMs,
      newDraftMs: fresh.elapsedMs,
      weightBytes: cold.weightBytes,
      warmWeightBytes: warm.weightBytes,
      newDraftWeightBytes: fresh.weightBytes,
      warmNetworkBytes: warm.bytes,
      newDraftNetworkBytes: fresh.bytes,
      heads: warm.heads,
      newDraftHeads: fresh.heads,
      [caption ? 'identicalTXT' : 'identicalPNG']: cold.sha256 === warm.sha256 && cold.sha256 === fresh.sha256,
    })
  }
}
console.log(JSON.stringify({ build, origin, results }, null, 2))
