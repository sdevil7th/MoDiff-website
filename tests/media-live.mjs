// Use the built Studio. Explicit --live opts into a potentially multi-GB model.
// node tests/media-live.mjs --live --task=wan [--cached [--new-draft] | --resume | --blocked]
// Add --fast-preview to a saved Wan --cached run after measuring its normal restart.
// On the invite dev server run --dev=invite --live --task=wan --interrupt,
// then replace --interrupt with --resume in a new process. Repeat for ace.
// qwen/multi require --research-evaluation. --reuse-qwen runs multi on qwen's test profile.
// Private beta.8 and beta.9: --upgrade uses the proven beta.7 profile for a fresh draft.
// --task=ace --repair requires beta.7's specific failed saved music restart.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { lstat, mkdir, mkdtemp, readFile, realpath, writeFile } from 'node:fs/promises'
import { basename, join, relative, resolve } from 'node:path'
import { chromium } from 'playwright'
import { preview } from 'vite'
import { browserOptions, buildId } from './browser-options.mjs'
import { dev, checkSocket } from './dev-server.mjs'
import { gpuRecovery } from './media-recovery.mjs'
import { formatStorage } from '../src/model-storage.ts'
import { digest, hosted, privateBrowser, protect, publicTarget, spaceDelivery } from './private-origin.mjs'
import {
  aceRepairBudget,
  beta7AceFailure,
  beta7Build,
  upgradedProfile,
  betaOrigin,
  mediaCases,
  takeAceRange,
  validateDownloaded,
  validateTransfer,
} from './media-evidence.mjs'
import { MEDIA_MODELS, mediaResources, QWEN_TEXT } from '../src/media/protocol.ts'

const args = process.argv.slice(2)
const task = args.find((arg) => arg.startsWith('--task='))?.slice(7)
assert(Object.hasOwn(mediaCases, task), 'Choose --task=wan, ace, qwen or multi')
const { workflow, title, format } = mediaCases[task]
const modelKey = task === 'multi' ? 'qwen' : task
const editing = modelKey === 'qwen'
const model = MEDIA_MODELS[modelKey]
const { configs, weights } = mediaResources(modelKey)
const cached = args.includes('--cached')
const fast = args.includes('--fast-preview')
const shared = args.includes('--reuse-qwen')
const fresh = args.includes('--new-draft')
assert(!fast || (task === 'wan' && cached && !fresh), 'Fast preview requires a saved video restart')
const resume = args.includes('--resume')
const interrupt = args.includes('--interrupt')
assert(!interrupt || (dev?.edition === 'invite' && !editing), 'Use --interrupt on invite dev Wan or ACE')
const upgrade = args.includes('--upgrade')
const repair = args.includes('--repair')
const blocked = args.includes('--blocked')
const reviewOnly = args.includes('--review-only')
assert(!reviewOnly || !hosted || publicTarget, 'No private sessions in review-only checks')
const reopen = cached && !fresh
const mode = blocked
  ? 'blocked'
  : reviewOnly
    ? 'review'
    : resume
      ? 'resume'
      : shared
        ? 'shared'
        : fresh
          ? 'new-cached'
          : cached
            ? 'cached'
            : upgrade
              ? 'upgrade'
              : repair
                ? 'repair'
                : interrupt
                  ? 'interrupt'
                  : 'cold'
const allowed = [
  ...(dev ? ['--dev=' + dev.edition] : []),
  '--live',
  '--private',
  ...(publicTarget ? ['--public=' + publicTarget] : []),
  '--task=' + task,
  '--cached',
  '--fast-preview',
  '--new-draft',
  '--blocked',
  '--resume',
  '--interrupt',
  '--upgrade',
  '--repair',
  '--reuse-qwen',
  '--research-evaluation',
  '--review-only',
]
assert(
  args.includes('--live') && args.every((arg) => allowed.includes(arg)),
  'Explicit --live and known flags required',
)
assert(
  [cached, shared, resume, interrupt, blocked, reviewOnly, upgrade, repair].filter(Boolean).length <= 1,
  'Conflicting media test modes',
)
assert(!fresh || cached, 'Use --new-draft with --cached')
assert(!shared || task === 'multi', 'Use --reuse-qwen with --task=multi')
assert(!repair || task === 'ace', 'Only ACE can repair the beta.7 cache')
assert(blocked || process.platform !== 'linux', 'Use --blocked for passive Linux checks')
if (editing && !blocked) {
  assert(['darwin', 'win32'].includes(process.platform))
  assert(args.includes('--research-evaluation'), 'Explicit private research opt-in required')
}

// Reuse a site origin only for the two tasks using the same checkpoint.
const port = 4872 + Object.keys(mediaCases).indexOf(modelKey)
const origin = dev?.origin || hosted || 'http://127.0.0.1:' + port
const location = (key) => (dev?.dir || 'output') + '/media-' + key + (hosted ? '/private' : '')
const root = location(task)
const out = root + '/' + (fast ? 'fast-cached' : mode)
await mkdir(out, { recursive: true })
const build = dev ? 'dev-' + dev.edition : buildId()
const load = async (path) => JSON.parse(await readFile(path, 'utf8'))
const write = (path, record) => writeFile(path, JSON.stringify(record, null, 2))

// The earlier QA directory stays read-only apart from Chrome's own profile.
// Resolve fixed sibling paths only. Never accept a profile path from the CLI.
async function upgradeProfile(current) {
  assert.equal(hosted, betaOrigin, 'Upgrade requires the private beta HTTPS origin')
  assert(['win32', 'darwin'].includes(process.platform))
  const version = (await load('package.json')).version
  assert(['0.4.0-beta.8', '0.4.0-beta.9'].includes(version))
  assert.notEqual(build, beta7Build)
  const nested = process.platform === 'win32' && basename(resolve('.')) === 'win'
  const stage = await realpath(nested ? '..' : '.')
  assert.equal(basename(stage), version === '0.4.0-beta.8' ? 'studio-beta8' : 'studio-beta9')
  const previous = resolve(stage, '..', 'studio-beta7', nested ? 'win' : '.')
  const checked = async (path) => {
    assert.equal(relative(path, await realpath(path)), '', 'Unexpected QA symlink')
    return path
  }
  const old = await load(await checked(join(previous, root, 'last-profile.json')))
  assert.equal(old.build, beta7Build)
  assert.equal(old.origin, origin)
  assert.equal(old.task, task)
  assert.equal(old.revision, model.revision)
  assert(old.owner === task || (task === 'multi' && old.owner === 'qwen'))
  assert(/^profile-[a-zA-Z0-9]{6}$/.test(old.name))
  const path = await checked(join(previous, location(old.owner), old.name))
  assert((await lstat(path)).isDirectory())
  const initial = repair || current?.initial === 'repair' ? 'repair' : 'upgrade'
  if (initial === 'repair') {
    assert.equal(version, '0.4.0-beta.8')
    assert.equal(task, 'ace')
  }
  const repaired = resolve(stage, '..', 'studio-beta8', nested ? 'win' : '.', 'output')
  if (task === 'ace' && initial !== 'repair') assert.equal(version, '0.4.0-beta.9')
  const upgradedFrom =
    initial === 'repair'
      ? await beta7AceFailure(join(previous, 'output'), process.platform)
      : await upgradedProfile(join(previous, 'output'), repaired, task, process.platform)
  assert.equal(old.series, upgradedFrom.series)
  assert.equal(old.initial, upgradedFrom.initial)
  const session = {
    build,
    origin,
    task,
    revision: model.revision,
    owner: old.owner,
    name: old.name,
    series: current?.series ?? randomUUID(),
    attempt: 1,
    upgradedFrom,
  }
  assert.notEqual(session.series, old.series)
  if (current) {
    assert(cached, 'Use the matching task upgrade before testing its warm restarts')
    assert.deepEqual(current, { ...session, initial })
    const first = await load(root + '/' + initial + '/record.json')
    assert.equal(first.mode, initial)
    assert.equal(first.series, session.series)
    assert.equal(first.build, build)
    assert.equal(first.origin, origin)
    assert.equal(first.platform, process.platform)
    assert.equal(first.browser, upgradedFrom.browser)
    assert.equal(first.task, task)
    assert.equal(first.revision, model.revision)
    assert.deepEqual(first.upgradedFrom, upgradedFrom)
    validateTransfer(first)
  }
  return { path, session }
}

// Reuse only an isolated profile created for this host, model and release.
// Keep failed attempts separate from any later success. Never promote a resume
// or a shared model to a cold run, even if the cached transfer is incomplete.
async function profileForRun() {
  if (upgrade || repair) return upgradeProfile()
  const prior = shared ? 'qwen' : task
  const last = (key) => location(key) + '/last-profile.json'
  const reuse = cached || resume || shared
  const session = reuse
    ? await load(last(prior))
    : {
        build,
        origin,
        task,
        owner: task,
        revision: model.revision,
        series: randomUUID(),
        name: basename(await mkdtemp(root + '/profile-')),
      }
  assert.equal(session.task, prior)
  assert.equal(session.origin, origin)
  assert.equal(session.revision, model.revision)
  assert.equal(session.build, build)
  if (session.upgradedFrom || ['upgrade', 'repair'].includes(session.initial)) return upgradeProfile(session)
  assert(session.owner === task || (task === 'multi' && session.owner === 'qwen'))
  assert(/^profile-[a-zA-Z0-9]{6}$/.test(session.name))
  const path = location(session.owner) + '/' + session.name
  const dir = await lstat(path)
  assert(dir.isDirectory() && !dir.isSymbolicLink())
  if (shared) {
    assert(['cold', 'resume'].includes(session.initial))
    const source = await load(location('qwen') + '/' + session.initial + '/record.json')
    assert.equal(source.series, session.series)
    assert(source.listedAfter)
    session.task = task
    session.series = randomUUID()
  }
  if (resume) {
    assert(!session.initial, 'Resume is only for an incomplete run. Use --cached after success.')
    assert(session.attempt, 'Missing earlier attempt')
  }
  if (cached) assert(session.initial, 'Complete a cold, resumed or shared run first')
  if (!cached && !blocked && !reviewOnly) {
    if (interrupt) session.interruption = true
    delete session.initial
    session.attempt = (shared ? 0 : session.attempt || 0) + 1
    await write(last(task), session)
  }
  return { path, session }
}

const { path: profile, session } = await profileForRun()
const interrupted = resume && session.interruption ? await load(root + '/interrupt/record.json') : undefined
if (interrupted) {
  assert(dev?.edition === 'invite' && !editing)
  assert.equal(interrupted.mode, 'interrupt')
  assert.equal(interrupted.build, build)
  assert.equal(interrupted.origin, origin)
  assert.equal(interrupted.platform, process.platform)
  assert.equal(interrupted.revision, model.revision)
  assert(interrupted.confirmed && interrupted.interruptionVerified && !interrupted.result)
}
const report = {
  build,
  origin,
  task,
  workflow,
  mode,
  series: session.series,
  upgradedFrom: session.upgradedFrom,
  attempt: session.attempt,
  platform: process.platform,
  modelKey,
  repo: model.id,
  revision: model.revision,
  errors: [],
  external: 0,
  bytes: 0,
  heads: 0,
  gets: 0,
  probes: 0,
  weightGets: 0,
  weightBytes: 0,
  weightFiles: [],
  ranges: repair ? [] : undefined,
  textEncoderBytes: 0,
  unmeasured: 0,
  confirmed: false,
}
const errors = report.errors
let server, context, page, finish, audit
const measurements = []
let confirmedAt
const identifier = 'media-' + task + '-' + (fast ? 'fast-cached' : mode)
const save = (name) => write(out + '/' + name + '.json', report)
const snap = (name) => page.screenshot({ path: out + '/' + name + '.png', animations: 'disabled' })

// Only pinned snapshots, pinned kernels and redirects observed from those
// sources may leave this origin. Never log an expiring signed destination.
async function monitor() {
  const known = new Set([...configs, ...weights])
  const budget = repair ? aceRepairBudget() : undefined
  const redirected = new Map()
  const kernel = /^https:\/\/huggingface\.co\/kernels\/webgpu-kernels\/[\w.-]+\/resolve\/[a-f0-9]{40}\/[\w./-]+$/
  const upstream = (req) => {
    while (req.redirectedFrom()) req = req.redirectedFrom()
    return redirected.get(req.url()) || req.url()
  }
  const external = (u) => u.origin !== origin && !['blob:', 'data:'].includes(u.protocol)
  const allowed = (u) =>
    u.protocol === 'https:' && (u.hostname === 'huggingface.co' || u.hostname.endsWith('.hf.co'))
  await context.route('**/*', (route) => {
    const req = route.request()
    const u = new URL(req.url())
    if (!external(u) || spaceDelivery(req)) return route.fallback()
    const url = upstream(req)
    if (
      session.upgradedFrom &&
      req.method() === 'GET' &&
      weights.includes(url) &&
      (budget
        ? !takeAceRange(budget, weights.indexOf(url), req.headers().range)
        : req.headers().range !== 'bytes=0-0')
    ) {
      errors.push('Blocked weight download during cache upgrade')
      return route.abort()
    }
    if (
      report.confirmed &&
      allowed(u) &&
      (known.has(url) || kernel.test(url)) &&
      ['HEAD', 'OPTIONS', 'GET'].includes(req.method())
    )
      return route.fallback()
    errors.push('Unapproved network request or request before consent')
    return route.abort()
  })
  context.on('request', (req) => {
    const u = new URL(req.url())
    if (!external(u) || spaceDelivery(req)) return
    report.external++
    if (!report.confirmed || !allowed(u)) errors.push('Unexpected external request')
  })
  context.on('response', (response) => {
    const req = response.request()
    if (!req.redirectedFrom() || !allowed(new URL(response.url()))) return
    const source = upstream(req)
    if (known.has(source) || kernel.test(source)) redirected.set(response.url(), source)
  })
  context.on('requestfinished', (req) => {
    if (!external(new URL(req.url())) || spaceDelivery(req)) return
    if (req.method() === 'HEAD') report.heads++
    if (req.method() !== 'GET') return
    measurements.push(
      (async () => {
        const response = await req.response()
        if (![200, 206].includes(response?.status())) return
        const size = (await req.sizes()).responseBodySize
        assert(Number.isSafeInteger(size) && size >= 0)
        report.gets++
        report.bytes += size
        const url = upstream(req)
        if (!weights.includes(url)) return
        if (response.status() === 206 && size === 1 && req.headers().range === 'bytes=0-0') {
          report.probes++
          return
        }
        report.weightGets++
        report.weightBytes += size
        if ((task === 'wan' || task === 'ace') && url === weights.at(-1)) {
          const range = req.headers().range
          assert(/^bytes=\d+-\d+$/.test(range))
          const start = req.timing().startTime
          ;(report.decoderTransfers ??= []).push({
            range, size, startMs: Math.round(start - confirmedAt), endMs: Date.now() - confirmedAt,
          })
        }
        if (repair) {
          assert.equal(response.status(), 206)
          report.ranges.push([weights.indexOf(url), req.headers().range, size])
        }
        if (url === QWEN_TEXT) report.textEncoderBytes += size
        if (size && !report.weightFiles.includes(url)) report.weightFiles.push(url)
      })().catch(() => report.unmeasured++),
    )
  })
}

// The content policy authorizes media display but not fetching blob URLs.
// Compare the rendered controls to the actual local source or UI download.
async function inspectControl(element, file) {
  return element.evaluate(async (control, encoded) => {
    const url = control.currentSrc || control.src
    if (!url.startsWith('blob:' + location.origin + '/')) throw Error('Unexpected result source')
    const sha = async (bytes) =>
      Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)))
        .map((byte) => byte.toString(16).padStart(2, '0'))
        .join('')
    const bytes = Uint8Array.fromBase64(encoded).buffer
    const sha256 = await sha(bytes)
    const read = async (width, height, source = control) => {
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const ctx = canvas.getContext('2d')
      ctx.drawImage(source, 0, 0)
      const { data } = ctx.getImageData(0, 0, width, height)
      let max = 0,
        min = 255
      for (let i = 0; i < data.length; i += 4) {
        const value = data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114
        max = Math.max(max, value)
        min = Math.min(min, value)
      }
      return { range: max - min, pixels: await sha(data.buffer) }
    }
    if (control instanceof HTMLImageElement) {
      await control.decode()
      const width = control.naturalWidth,
        height = control.naturalHeight
      const image = await createImageBitmap(new Blob([bytes], { type: 'image/png' }))
      try {
        const actual = await read(width, height)
        if (
          image.width !== width ||
          image.height !== height ||
          actual.pixels !== (await read(width, height, image)).pixels
        )
          throw Error('Rendered image differs from the supplied file')
        return { sha256, width, height, ...actual }
      } finally {
        image.close()
      }
    }
    const event = (name) =>
      new Promise((resolve, reject) => {
        const done = (e) => {
          clearTimeout(timer)
          control.removeEventListener(name, done)
          control.removeEventListener('error', done)
          if (e?.type === name) resolve()
          else reject(Error('Media decode failed while waiting for ' + name))
        }
        const timer = setTimeout(done, 25000)
        control.addEventListener(name, done)
        control.addEventListener('error', done)
      })
    if (control.readyState < 1) {
      const metadata = event('loadedmetadata')
      control.preload = 'auto'
      control.load()
      await metadata
    }
    const duration = control.duration
    if (control instanceof HTMLAudioElement) {
      const audio = await new OfflineAudioContext(2, 1, 48000).decodeAudioData(bytes)
      const rms = []
      for (let i = 0; i < audio.numberOfChannels; i++) {
        let sum = 0
        for (const sample of audio.getChannelData(i)) sum += sample * sample
        rms.push(Math.sqrt(sum / audio.length))
      }
      return {
        sha256,
        duration,
        channels: audio.numberOfChannels,
        sampleRate: audio.sampleRate,
        samples: audio.length,
        rms,
      }
    }
    if (!(control instanceof HTMLVideoElement)) throw Error('Unexpected result control')
    control.pause()
    const width = control.videoWidth,
      height = control.videoHeight
    const frames = []
    for (const at of [0.5 / 16, duration - 0.5 / 16]) {
      const ready = event('seeked')
      control.currentTime = at
      await ready
      frames.push(await read(width, height))
    }
    return { sha256, width, height, duration, frames }
  }, file.toString('base64'))
}

const prompts = {
  wan: 'A small red sailboat glides across a sunlit alpine lake, water ripples, the camera pans slowly.',
  ace: 'Upbeat acoustic folk song with bright guitar, steady hand percussion and warm clear vocals.',
  qwen: 'Change the red sail to bright yellow. Keep the boat, lake and mountains unchanged.',
  multi: 'Place the fox from Picture 2 on the sailboat in Picture 1. Keep the lake and mountains.',
}
const prompt = prompts[task]
const lyrics = 'Morning light, open skies.'
const negativePrompt = 'blurry, distorted, watermark'
const seed = '821'
const button = (target, name) => target.getByRole('button', { name, exact: true })
const download = async (control) => {
  const [file] = await Promise.all([page.waitForEvent('download'), control.click()])
  assert(
    file
      .suggestedFilename()
      .toLowerCase()
      .endsWith('.' + format),
  )
  return file
}

async function exercise() {
  await page.goto(origin + '/robots.txt')
  report.before = await page.evaluate(async () => ({
    caches: await caches.keys(),
    databases: (await indexedDB.databases()).map((db) => db.name),
    storage: localStorage.length,
  }))
  if (cached || shared || upgrade || repair) {
    assert(report.before.caches.includes('resource-cache-v1'))
    for (const url of weights)
      assert(report.before.databases.includes(url.endsWith('.gguf') ? 'gguf-cache-v1' : 'safetensors-cache-v1'))
  } else if (!resume) assert.deepEqual(report.before, { caches: [], databases: [], storage: 0 })
  if (interrupt || interrupted) audit = await gpuRecovery(context, page, report, interrupted)

  const frame = page.frameLocator('iframe')
  const nodes = frame.locator('.react-flow__node')
  const run = frame.getByTestId('studio-run')
  const pickup = button(nodes, 'Choose model').first()
  const dialog = frame.getByRole('dialog', { name: 'Choose model', exact: true })
  const choice = dialog.getByTestId('browser-model')
  const modelButton = choice.getByRole('button').first()
  const mine = button(frame, 'My workflows')
  const saved = frame.getByRole('button', { name: new RegExp('^' + title, 'i') }).first()
  const settle = async () => {
    await pickup.waitFor()
    await frame.getByText('Preparing workflow', { exact: true }).waitFor({ state: 'hidden' })
    await frame.getByTestId('web-readiness').waitFor()
  }
  const inventory = async (expected) => {
    await pickup.click()
    await button(dialog, 'Downloaded').click()
    const available = choice.getByText(model.name, { exact: true })
    const empty = dialog.getByText(/No complete download for this task/)
    if (expected === undefined) await available.or(empty).first().waitFor()
    else if (expected) await available.waitFor()
    else await empty.waitFor()
    const listed = await available.isVisible()
    if (listed) assert.match(await modelButton.innerText(), /Downloaded/)
    if (expected !== undefined) assert.equal(listed, expected)
    return listed
  }
  const field = (name) => nodes.getByLabel(name, { exact: true })
  let sources = []
  const settings = async (edit) => {
    const entries = [
      ['Browser prompt', prompt],
      ['Seed', seed],
    ]
    if (task === 'ace') entries.push(['Lyrics', lyrics])
    if (task === 'wan') entries.push(['Negative prompt', negativePrompt])
    for (const [name, value] of entries) {
      const control = field(name)
      if (edit) {
        await control.fill(value)
        await control.blur()
      }
      assert.equal(await control.inputValue(), value)
    }
  }
  const saveAndRestore = async () => {
    await frame.getByTestId('topbar-save-workflow').click()
    if (!(await mine.isVisible())) await button(frame, 'Workflow library').click()
    await mine.click()
    await saved.waitFor()
    report.saved = true
    await button(frame, 'Workflow library').click()
    await page.reload()
    await settle()
    await settings(false)
    report.restored = true
    report.listedAfter = await inventory(!reviewOnly)
    if (reviewOnly) await button(dialog, 'Browser compatible').click()
    assert.equal(await modelButton.getAttribute('aria-pressed'), 'true')
    await snap('restored')
  }

  await page.goto(origin + '/app/')
  if (reopen) {
    await button(frame, 'Open saved workflow').click()
    await mine.click()
    await saved.click()
    if (await mine.isVisible()) await button(frame, 'Workflow library').click()
  } else {
    await frame.getByPlaceholder('Search workflows and actions').fill(editing ? 'edit' : title.toLowerCase())
    await frame.getByTestId('workflow-task-' + workflow).click()
  }
  await settle()
  if (reopen) {
    await frame
      .getByTestId('web-readiness')
      .getByText(/Downloaded/)
      .waitFor()
    await settings(false)
    report.savedChoiceRestored = true
  } else assert(await run.isDisabled())
  report.listed = await inventory(resume && !interrupted ? undefined : cached || shared || upgrade)
  await snap('downloaded')
  if (!report.listed) await button(dialog, 'Browser compatible').click()
  await choice.getByText(model.name, { exact: true }).waitFor()
  if (repair || interrupted) {
    assert.equal(report.listed, false)
    assert.match(await modelButton.innerText(), /Partial download/)
    report.inventoryStatus = 'Partial download'
  }
  await snap('choose')
  if (blocked) {
    await choice
      .locator('p')
      .filter({ hasText: /GPU|browser|adapter|driver|Linux/i })
      .waitFor()
    report.blockedReason = await choice.locator('p').first().innerText()
    assert(await modelButton.isDisabled())
    assert(await run.isDisabled())
    return
  }
  if (!reopen) {
    assert.equal(await modelButton.getAttribute('aria-pressed'), 'false')
    report.freshChoice = true
  }
  await modelButton.click()
  await dialog.waitFor({ state: 'hidden' })
  report.input = { prompt, seed: Number(seed), steps: task === 'wan' ? 30 : 8 }
  if (task === 'ace') report.input.lyrics = lyrics
  if (repair) assert.deepEqual(report.input, { ...session.upgradedFrom.failedRestart.input, steps: 8 })
  if (task === 'wan') report.input.negativePrompt = negativePrompt
  if (interrupted) assert.deepEqual(report.input, interrupted.input)
  if (editing) {
    const files = ['output/upscale/input.png']
    if (task === 'multi') files.push('output/upscale/reference.png')
    sources = await Promise.all(files.map((file) => readFile(file)))
    report.input.sources = sources.map(digest)
    assert.equal(new Set(report.input.sources).size, files.length)
    await field('Source PNG').setInputFiles(files)
    const previews = nodes.locator('img[alt="Source PNG"]')
    await previews.nth(files.length - 1).waitFor()
    assert.equal(await previews.count(), files.length)
    const checkOrder = async (ordered) => {
      for (const [i, bytes] of ordered.entries()) {
        const visible = previews.nth(i)
        if (task === 'multi')
          assert.equal(await visible.evaluate((img) => img.parentElement.innerText.trim()), 'Picture ' + (i + 1))
        await inspectControl(visible, bytes)
      }
    }
    await checkOrder(sources)
    if (task === 'multi') {
      const swap = button(nodes, 'Swap order')
      await swap.click()
      await checkOrder([...sources].reverse())
      await swap.click()
      await checkOrder(sources)
      report.checkedOrder = true
    }
  }
  await settings(!reopen)
  await run.click()
  const review = page.getByRole('dialog', { name: 'Run in browser' })
  const confirm = interrupted
    ? button(review, 'Resume and run')
    : review.getByRole('button', { name: /^(Run on device|Resume and run)$/ })
  await confirm.waitFor()
  const summary = await review.innerText()
  const preview = review.getByRole('checkbox', { name: 'Fast video preview' })
  if (task === 'wan') {
    assert.equal(await preview.isChecked(), false)
    if (fast || reviewOnly) {
      await preview.check()
      assert(await preview.isChecked())
      if (fast) report.input.fastPreview = true
    }
  } else assert.equal(await preview.count(), 0)
  assert(summary.includes(model.name) && summary.includes(prompt) && summary.includes('Seed ' + seed))
  assert(summary.includes('Seed ' + seed + ' · ' + report.input.steps + ' steps'))
  if (task === 'ace') assert(summary.includes(lyrics) && summary.includes('5 s stereo music'))
  if (task === 'wan')
    assert(summary.includes(negativePrompt) && summary.includes('512 × 288 · 17 frames at 16 fps'))
  if (interrupted) {
    report.savedAmount = formatStorage(audit.initialBytes)
    assert(summary.includes('Partial download. ' + report.savedAmount + ' saved in this browser'))
  } else if (resume) assert.match(summary, /Downloaded in this browser|Partial download|First download/)
  else
    assert(
      summary.includes(
        report.listed ? 'Downloaded in this browser' : repair ? 'Partial download' : 'First download',
      ),
    )
  if (editing) {
    for (const [i, bytes] of sources.entries()) {
      const thumbnail = review.getByRole('img', { name: 'Picture ' + (i + 1), exact: true })
      await inspectControl(thumbnail, bytes)
    }
    const consent = review.getByRole('checkbox', { name: 'Research evaluation only', exact: true })
    assert(!(await consent.isChecked()))
    assert(await confirm.isDisabled())
    await snap('license')
    if (!reviewOnly) {
      await consent.check()
      assert(await consent.isChecked())
      report.researchConfirmed = true
    }
  }
  await snap('review')
  assert.deepEqual(errors, [])
  assert.equal(report.external, 0)
  if (reviewOnly) {
    await button(review, 'Cancel').click()
    await review.waitFor({ state: 'hidden' })
    if (task === 'wan') {
      await run.click()
      assert.equal(await preview.isChecked(), false)
      await button(review, 'Cancel').click()
      await review.waitFor({ state: 'hidden' })
    }
    await saveAndRestore()
    assert.equal(report.external, 0)
    return
  }
  const start = Date.now()
  await save('preflight')
  report.confirmed = true
  if (task === 'wan') {
    // Watch only the numbered, visible progress changes. Do not record prompts or signed URLs.
    await review.evaluate((dialog) => {
      const steps = []
      const start = performance.now()
      const observer = new MutationObserver(() => {
        const label = dialog.querySelector('[role=status]')?.textContent
        const match = label?.match(/^Step (\d+) of 30$/)
        if (match && Number(match[1]) !== steps.at(-1)?.step)
          steps.push({ step: Number(match[1]), ms: Math.round(performance.now() - start) })
      })
      observer.observe(dialog, { childList: true, subtree: true, characterData: true })
      window.readVideoProgress = () => {
        observer.disconnect()
        return steps
      }
    })
  }
  confirmedAt = Date.now()
  await confirm.click()
  if (task === 'wan') assert(await preview.isDisabled())
  const result = review.getByTestId('media-result')
  const failure = review.getByRole('alert')
  const heartbeat = setInterval(() => {
    console.log(
      task,
      mode,
      'elapsed seconds',
      Math.floor((Date.now() - start) / 1000),
      'received weight MB',
      Math.floor(report.weightBytes / 1_000_000),
    )
  }, 60000)
  try {
    const waiting = [result.or(failure).first().waitFor({ timeout: 5_400_000 })]
    if (dev)
      waiting.push(
        page.waitForEvent('framenavigated', { predicate: (f) => f === page.mainFrame(), timeout: 0 }).then(() => {
          throw Error('Unexpected dev page reload while running a media model')
        }),
      )
    await Promise.race(waiting)
  } finally {
    clearInterval(heartbeat)
  }
  if (interrupt) {
    assert(await failure.isVisible(), 'The interrupted run unexpectedly produced output')
    const alert = await failure.innerText()
    assert(/Download interrupted/i.test(alert) && !/https?:|[?&]Signature=/i.test(alert))
    await button(review, 'Resume and run').waitFor()
    assert(await button(review, 'Resume and run').isEnabled())
    assert.match(await review.innerText(), /Partial download\. [\d.]+ (MB|GB) saved in this browser/)
    assert.equal(await result.count(), 0)
    await snap('interrupted')
    await button(review, 'Cancel').click()
    await review.waitFor({ state: 'hidden' })
    await settings(false)
    report.interruptionVerified = true
    return
  }
  if (await failure.isVisible()) throw Error('Studio reported a media error. See failure screenshot.')
  report.elapsedMs = Date.now() - start
  if (task === 'wan') {
    report.videoProgress = await page.evaluate(() => window.readVideoProgress())
    assert.equal((await review.innerText()).includes('Fast video preview'), fast)
  }
  const label = 'Download ' + format.toUpperCase()
  const dialogFile = await download(button(review, label))
  if (task === 'wan') assert.equal(dialogFile.suggestedFilename(), fast ? 'modiff-preview.mp4' : 'modiff-result.mp4')
  const dialogBytes = await readFile(await dialogFile.path())
  report.result = await inspectControl(result, dialogBytes)
  await snap('result')
  validateDownloaded(task, dialogBytes, report.result)
  await button(review, 'Done').click()
  const previewControl = nodes.getByTestId('media-result')
  await previewControl.waitFor()
  const canvasLink = nodes.getByRole('link', { name: label, exact: true })
  assert.equal(await canvasLink.getAttribute('href'), await previewControl.getAttribute('src'))
  const canvasResult = await inspectControl(previewControl, dialogBytes)
  assert.deepEqual(canvasResult, report.result, 'Canvas media differs from review')
  await button(frame, 'Fit workflow in view').and(frame.locator('[aria-busy="true"]')).waitFor({ state: 'hidden' })
  await snap('preview')
  const canvasFile = await download(canvasLink)
  const target = out + '/result.' + format
  await canvasFile.saveAs(target)
  const bytes = await readFile(target)
  validateDownloaded(task, bytes, canvasResult)
  assert.equal(digest(bytes), digest(dialogBytes))
  if (editing) assert(!report.input.sources.includes(report.result.sha256), 'Unexpected source file as result')

  await saveAndRestore()
}

try {
  if (!hosted && !dev) server = await preview({ preview: { host: '127.0.0.1', port, strictPort: true } })
  context = await chromium.launchPersistentContext(profile, {
    ...browserOptions(),
    ...privateBrowser,
    headless: true,
    serviceWorkers: 'block',
    acceptDownloads: true,
    viewport: { width: 1600, height: 1040 },
  })
  report.browser = context.browser().version()
  if (session.upgradedFrom) assert.equal(report.browser, session.upgradedFrom.browser, 'Chrome version changed')
  finish = await protect(context, identifier)
  await monitor()
  page = await context.newPage()
  page.setDefaultTimeout(60000)
  page.on('pageerror', () => errors.push('Uncaught browser error'))
  checkSocket(page, errors)
  await exercise()
  await Promise.all(measurements)
  await audit?.finish()
  report.weightFiles.sort()
  await finish?.()
  assert.deepEqual(errors, [])
  if (!reviewOnly && !interrupt) validateTransfer(report)
  await save('record')
  if (!cached && !blocked && !reviewOnly && !interrupt) {
    session.initial = mode
    await write(root + '/last-profile.json', session)
  }
  console.log('Studio media verified', task, mode, build, report.elapsedMs ?? 'no run', report.weightBytes)
} catch (error) {
  await page?.screenshot({ path: out + '/failure.png' }).catch(() => {})
  await Promise.all(measurements)
  report.weightFiles.sort()
  await save('failure')
  // Keep partial transfer evidence if another retry follows a failed resume.
  if (resume) await save('failure-' + session.attempt)
  throw error
} finally {
  await context?.close()
  await server?.close()
}
