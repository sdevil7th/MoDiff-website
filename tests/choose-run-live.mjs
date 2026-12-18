// Two separate invocations ensure a restarted browser reads persisted model files.
// node tests/choose-run-live.mjs --live --task=depth [--cached [--new-draft]]
// The same flags apply to --task=caption. Use --interrupt separately on either CPU task.
// Use --task=generate for Bonsai (~3.9 GB), or --task=blocked for passive GPU checks.
import assert from 'node:assert/strict'
import { lstat, mkdir, mkdtemp, readFile, realpath, writeFile } from 'node:fs/promises'
import { basename, join, relative, resolve } from 'node:path'
import { chromium } from 'playwright'
import { preview } from 'vite'
import { browserOptions, buildId } from './browser-options.mjs'
import { digest, hosted, privateBrowser, protect, publicTarget, spaceDelivery } from './private-origin.mjs'
import { MODEL } from '../src/generation/protocol.ts'
import { ASSIST_MODELS, cachedFiles, cacheName } from '../src/assist/protocol.ts'
import { beta8Build, betaOrigin, inviteOrigin } from './media-evidence.mjs'
import { dev, checkSocket } from './dev-server.mjs'
import { gpuRecovery } from './media-recovery.mjs'
import { assistRecovery } from './assist-recovery-live.mjs'

const task = process.argv.find((arg) => arg.startsWith('--task='))?.slice(7)
const cached = process.argv.includes('--cached')
const newDraft = process.argv.includes('--new-draft')
const upgrade = process.argv.includes('--upgrade')
const resume = process.argv.includes('--resume')
const disconnect = process.argv.includes('--disconnect')
const recovery = dev?.edition === 'invite' && (resume || disconnect)
assert(!disconnect || (recovery && !resume && !cached && !upgrade))
assert(
  !resume || (!cached && (recovery || (task === 'generate' && [betaOrigin, inviteOrigin].includes(hosted)))),
  'Resume a private interrupted Bonsai run only',
)
assert(!upgrade || (newDraft && hosted === betaOrigin), 'Upgrade requires a fresh draft on the private site')
assert(!newDraft || cached, 'Use --new-draft with a previously populated test profile')
const reopen = cached && !newDraft
assert(process.argv.includes('--live'), 'Explicit --live opt-in required for model downloads')
assert(['generate', 'depth', 'caption', 'blocked'].includes(task))
assert(!(process.platform === 'linux' && task === 'generate'), 'Use --task=blocked for passive Linux checks')
const depth = task === 'depth'
const caption = task === 'caption'
const cpu = depth || caption
const dropPart = process.argv.includes('--drop-runtime-part')
const runtimeTest = (publicTarget || hosted === 'https://modiff.sourav-das.in') && cpu
assert(!dropPart || (runtimeTest && !cached), 'Runtime fault injection requires a fresh hosted CPU profile')
const interrupt = process.argv.includes('--interrupt')
assert(!interrupt || (cpu && !cached))
const blocked = task === 'blocked'
assert(!recovery || (!blocked && !interrupt && !upgrade))
assert(!(cached && blocked))
const model = cpu ? ASSIST_MODELS[task] : MODEL
const workflow = caption ? 'image_to_text' : depth ? 'depth_estimation' : 'text_to_image'
const title = caption ? 'Image to text' : depth ? 'Depth estimation' : 'Text to image'
const key = interrupt ? (caption ? 'caption-stop' : 'stop') : task
const port = 4869
const base = dev?.origin || hosted || 'http://127.0.0.1:' + port
const output = (dev?.dir || 'output') + '/choose-' + key + (hosted ? '/private' : '')
const run = newDraft ? 'new-cached' : cached ? 'cached' : resume ? 'resume' : disconnect ? 'interrupt' : 'cold'
const paths = output + '/' + run
await mkdir(paths, { recursive: true })
const last = output + '/last-profile.txt'
let profile, prior, interrupted
if (upgrade) {
  // Only reopen a verified QA profile in the fixed sibling release. No user-supplied paths.
  const nested = process.platform === 'win32' && basename(resolve('.')) === 'win'
  const stage = await realpath(nested ? '..' : '.')
  assert.equal(basename(stage), 'studio-beta9')
  const previous = resolve(stage, '..', 'studio-beta8', nested ? 'win' : '.', output)
  const checked = async (...parts) => {
    const path = join(previous, ...parts)
    assert.equal(relative(path, await realpath(path)), '', 'Unexpected QA symlink')
    return path
  }
  prior = JSON.parse(await readFile(await checked('new-cached', 'record.json'), 'utf8'))
  assert.equal(prior.build, beta8Build)
  assert.equal(prior.platform, process.platform)
  assert.equal(prior.task, task)
  assert(prior.newDraftWithExistingDownload && prior.cached && !prior.weightGets && !prior.unmeasured)
  const name = await readFile(await checked('last-profile.txt'), 'utf8')
  assert(/^profile-[a-zA-Z0-9]{6}$/.test(name))
  profile = await checked(name)
  assert((await lstat(profile)).isDirectory())
} else if (cached || resume) {
  const name = await readFile(last, 'utf8')
  assert(/^profile-[a-zA-Z0-9]{6}$/.test(name))
  profile = output + '/' + name
  if (resume && recovery) {
    assert.equal(relative(resolve(profile), await realpath(profile)), '')
    interrupted = JSON.parse(await readFile(output + '/interrupt/record.json', 'utf8'))
    assert(interrupted.interruptionVerified && !interrupted.result)
    assert.equal(interrupted.series, name)
    assert.equal(interrupted.development, dev.origin)
    assert.equal(interrupted.platform, process.platform)
    assert.equal(interrupted.task, task)
  } else if (resume) {
    assert.equal(relative(resolve(profile), await realpath(profile)), '')
    const start = JSON.parse(await readFile('output/private/choose-generate.json', 'utf8'))
    assert.equal(start.origin, hosted)
    assert.equal(start.build, buildId())
    assert.deepEqual(start.before, { secure: true, caches: [], databases: [], storage: 0 })
    await assert.rejects(lstat(output + '/cold/record.json'), { code: 'ENOENT' })
    interrupted = JSON.parse(await readFile(output + '/cold/failure.json', 'utf8'))
    assert.equal(interrupted.build, buildId())
    assert.equal(interrupted.task, task)
    assert.equal(interrupted.platform, process.platform)
    assert(!interrupted.cached && interrupted.weightBytes > 0 && !interrupted.unmeasured)
    assert(interrupted.undoRedo && !interrupted.result)
  }
} else {
  profile = await mkdtemp(output + '/profile-')
  await writeFile(last, basename(profile))
}

const report = {
  task,
  cached,
  ...(dev ? { development: dev.origin, edition: dev.edition, series: basename(profile) } : { build: buildId() }),
  platform: process.platform,
  heads: 0,
  rangeProbes: 0,
  gets: 0,
  bytes: 0,
  weightGets: 0,
  weightBytes: 0,
  unmeasured: 0,
}
const errors = []
const measurements = []
const onnx = new Set()
let ctx,
  page,
  server,
  consent = false
try {
  if (!hosted && !dev) server = await preview({ preview: { host: '127.0.0.1', port, strictPort: true } })
  ctx = await chromium.launchPersistentContext(profile, {
    ...browserOptions(),
    ...privateBrowser,
    headless: true,
    acceptDownloads: true,
    serviceWorkers: 'block',
    viewport: { width: 1600, height: 1040 },
  })
  report.browser = ctx.browser().version()
  if (prior) {
    assert.equal(report.browser, prior.browser)
    assert.notEqual(report.build, prior.build)
    report.upgradedFrom = prior.build
  }
  if (interrupted) {
    assert.equal(report.browser, interrupted.browser)
    report.interruptedWeightBytes = interrupted.weightBytes
  }
  const finish = await protect(ctx, 'choose-' + key + (cached || resume ? '-' + run : ''))
  if (runtimeTest) {
    const runtime = { requests: [], dropped: false, completeFile: 0 }
    report.runtime = runtime
    report.runtimeManifests = 0
    await ctx.route((url) => url.origin === hosted && /^\/assets\/[^/]+\.wasm(?:\.part\/.*)?$/.test(url.pathname), async (route) => {
      const path = new URL(route.request().url()).pathname
      if (!consent) errors.push('Runtime requested before consent')
      if (path.endsWith('.wasm.part/manifest.json')) {
        report.runtimeManifests++
        return route.fallback()
      }
      const index = /\.wasm\.part\/(\d+)$/.exec(path)?.[1]
      if (!index) runtime.completeFile++
      else runtime.requests.push(Number(index))
      if (dropPart && index === '5' && !runtime.dropped) {
        runtime.dropped = true
        return route.abort('connectionreset')
      }
      return route.fallback()
    })
  }
  const external = (req) => {
    const url = new URL(req.url())
    return url.origin !== base && !['blob:', 'data:'].includes(url.protocol) && !spaceDelivery(req)
  }
  await ctx.route('**/*', (route) => {
    const req = route.request()
    if (!external(req)) return route.fallback()
    const url = new URL(req.url())
    if (
      !consent ||
      (upgrade &&
        req.method() === 'GET' &&
        (cpu || (/\.(gguf|safetensors|onnx)$/.test(url.pathname) && req.headers().range !== 'bytes=0-0'))) ||
      url.protocol !== 'https:' ||
      !(url.hostname === 'huggingface.co' || url.hostname.endsWith('.hf.co')) ||
      !['GET', 'HEAD', 'OPTIONS'].includes(req.method())
    ) {
      errors.push('Unexpected request or download before consent')
      return route.abort()
    }
    return route.fallback()
  })
  ctx.on('requestfinished', (req) => {
    if (!external(req)) return
    if (req.method() === 'HEAD') report.heads++
    if (req.method() !== 'GET') return
    measurements.push(
      (async () => {
        const response = await req.response()
        if (![200, 206].includes(response?.status())) return
        let initial = req
        while (initial.redirectedFrom()) initial = initial.redirectedFrom()
        const path = new URL(initial.url()).pathname
        report.gets++
        const bytes = Math.max(0, (await req.sizes()).responseBodySize)
        report.bytes += bytes
        // Diffusers.js may fall back from a failed HEAD to a one-byte range
        // probe. Count that traffic explicitly and separately from weights.
        if (response.status() === 206 && initial.headers().range === 'bytes=0-0' && bytes === 1) {
          report.rangeProbes++
        } else if (
          /\.(safetensors|onnx)$/.test(path) ||
          (!path.includes('/kernels/') && response.status() === 206)
        ) {
          report.weightGets++
          report.weightBytes += bytes
          if (caption && bytes > 0 && path.endsWith('.onnx')) onnx.add(initial.url())
        }
      })().catch(() => report.unmeasured++),
    )
  })
  page = await ctx.newPage()
  page.setDefaultTimeout(45000)
  page.on('pageerror', () => errors.push('Uncaught browser error'))
  checkSocket(page, errors)
  const snap = (name) => page.screenshot({ path: paths + '/' + name + '.png', animations: 'disabled' })
  const frame = page.frameLocator('iframe')
  const nodes = frame.locator('.react-flow__node')
  const picker = nodes.getByRole('button', { name: 'Choose model', exact: true }).first()
  const dialog = frame.getByRole('dialog', { name: 'Choose model', exact: true })
  const option = dialog.getByTestId('browser-model')
  const choose = option.getByRole('button').first()
  const runButton = frame.getByTestId('studio-run')
  const button = (root, name) => root.getByRole('button', { name, exact: true })
  const prompt = nodes.getByRole('textbox', { name: 'Prompt *', exact: true })
  const seed = nodes.getByLabel('Seed', { exact: true })
  const size = nodes.getByLabel('Output size', { exact: true })
  const text = 'A photograph of a red sailboat on a turquoise alpine lake, snowy peaks in sunlight.'
  const instruction = 'Describe this picture in one sentence.'
  const question = nodes.getByLabel('Caption prompt', { exact: true })
  const tokens = nodes.getByLabel('Max new tokens', { exact: true })
  const checkCaptionControls = async () => {
    assert.equal(await question.inputValue(), instruction)
    assert.equal(await tokens.inputValue(), '64')
  }
  const checkCaptionCache = async () => {
    const files = await page.evaluate(async (name) => {
      if (!(await caches.has(name))) return []
      return (await (await caches.open(name)).keys()).map((file) => file.url)
    }, cacheName('caption'))
    assert.equal(cachedFiles('caption', files), 'Cached on device')
  }
  const settle = async () => {
    await picker.waitFor()
    await frame.getByText('Preparing workflow', { exact: true }).waitFor({ state: 'hidden' })
    assert.equal(await nodes.count(), caption ? 3 : 4)
  }
  const inventory = async (expected) => {
    await picker.click()
    await button(dialog, 'Downloaded').click()
    if (expected) {
      await option.getByText(model.name, { exact: true }).waitFor()
      assert.match(await choose.innerText(), /Downloaded/)
    } else {
      await dialog.getByText(/No complete download for this task/).waitFor()
      assert.equal(await option.count(), 0)
    }
  }
  await page.goto(base + '/robots.txt')
  const audit = recovery && (await (cpu ? assistRecovery : gpuRecovery)(ctx, page, report, interrupted))
  const before = await page.evaluate(async () => ({
    caches: await caches.keys(),
    databases: (await indexedDB.databases()).map((db) => db.name),
  }))
  if (cached || resume) {
    assert(before.caches.includes(cpu ? cacheName(task) : 'bonsai-image-v1'))
    if (runtimeTest && cached) assert(before.caches.includes('modiff-runtime-v1'))
    if (caption && !resume) await checkCaptionCache()
    if (!cpu) assert(before.databases.includes('bonsai-image-v1'))
  } else assert.deepEqual(before, { caches: [], databases: [] })
  if (dev) report.before = before
  await page.goto(base + '/app/')
  if (reopen) {
    await button(frame, 'Open saved workflow').click()
    const mine = button(frame, 'My workflows')
    await mine.click()
    await frame.getByTestId('my-workflows').getByTitle(title, { exact: true }).click()
    if (await mine.isVisible()) await button(frame, 'Workflow library').click()
  } else {
    if (cpu) await frame.getByPlaceholder('Search workflows and actions').fill(title.toLowerCase())
    await frame.getByTestId('workflow-task-' + workflow).click()
  }
  await settle()
  if (!reopen) assert(await runButton.isDisabled())
  else {
    await frame
      .getByTestId('web-readiness')
      .getByText(/Downloaded/)
      .waitFor()
    if (caption) await checkCaptionControls()
    if (!cpu) {
      await size.waitFor()
      assert.equal(await prompt.inputValue(), text)
      assert.equal(await size.inputValue(), '512')
      assert.equal(await seed.inputValue(), '821')
    }
    report.savedChoiceRestored = true
  }
  await inventory(cached)
  if (newDraft) {
    // The task inherits the model files but must still ask for its own choice.
    assert.equal(await choose.getAttribute('aria-pressed'), 'false')
    report.newDraftWithExistingDownload = true
  }
  await snap('downloaded')
  if (!cached) await button(dialog, 'Browser compatible').click()
  await option.getByText(model.name, { exact: true }).waitFor()
  await snap('choose')
  assert.deepEqual(errors, [])
  if (blocked) {
    assert(await choose.isDisabled())
    report.blockedReason = await option.locator('p').innerText()
    assert.match(report.blockedReason, /GPU|device|browser|adapter|driver|support/i)
    assert(await runButton.isDisabled())
  } else {
    await choose.click()
    await dialog.waitFor({ state: 'hidden' })
    if (cpu) {
      await nodes.getByLabel('Source PNG', { exact: true }).setInputFiles('output/upscale/input.png')
      await nodes.locator('img[alt="Source PNG"]').waitFor()
      if (depth && dev) report.input = { source: digest(await readFile('output/upscale/input.png')) }
      if (caption) {
        if (!reopen) {
          await question.fill(instruction)
          await question.blur()
          await tokens.fill('64')
          await tokens.blur()
        }
        await checkCaptionControls()
        report.captionInput = {
          prompt: instruction,
          maxNewTokens: 64,
          source: digest(await readFile('output/upscale/input.png')),
          model: model.id,
          revision: model.revision,
        }
      }
    } else {
      if (!reopen) {
        await size.waitFor()
        const modifier = process.platform === 'darwin' ? 'Meta' : 'Control'
        await runButton.press(modifier + '+z')
        await size.waitFor({ state: 'hidden' })
        assert(await runButton.isDisabled())
        await runButton.press(modifier + '+Shift+z')
        await size.waitFor()
        assert(await runButton.isEnabled())
        report.undoRedo = true
      }
      await size.selectOption('512')
      await seed.fill('821')
      await seed.blur()
      await prompt.fill(text)
      await prompt.blur()
      if (dev) report.input = { prompt: text, seed: 821, width: 512, height: 512 }
    }
    await runButton.click()
    const review = page.getByRole('dialog', { name: 'Run in browser' })
    const confirm =
      resume && recovery
        ? button(review, 'Resume and run')
        : review.getByRole('button', { name: /^(Run on device|Resume and run)$/ })
    await confirm.waitFor()
    const summary = await review.innerText()
    assert(summary.includes(model.name))
    assert(
      summary.includes(cached ? 'Downloaded in this browser' : resume ? 'Partial download' : 'First download'),
    )
    if (!cpu) assert(summary.includes(text) && summary.includes('512') && summary.includes('821'))
    if (caption) assert(summary.includes(instruction) && summary.includes('Up to 64 new tokens'))
    await snap('review')
    assert.deepEqual(errors, [])
    assert.equal(report.gets + report.heads, 0)
    consent = true
    if (interrupt) {
      const weights = ctx.waitForEvent('request', {
        predicate: (r) =>
          r.url().startsWith('https://huggingface.co/' + model.id + '/resolve/' + model.revision + '/') &&
          r.url().endsWith('.onnx'),
        timeout: 90000,
      })
      await button(review, 'Run on device').click()
      await weights
      await button(review, 'Stop').click()
      await review
        .getByRole('alert')
        .filter({ hasText: /Stopped/ })
        .waitFor()
      await snap('stopped')
      await button(review, 'Cancel').click()
      await nodes.locator('img[alt="Source PNG"]').waitFor()
      if (caption) await checkCaptionControls()
      await runButton.click()
      if (caption) await review.getByText(instruction, { exact: false }).waitFor()
      report.stoppedBeforeRetry = true
    }
    const start = Date.now()
    if (recovery && resume)
      assert.deepEqual(report.input ?? report.captionInput, interrupted.input ?? interrupted.captionInput)
    await confirm.click()
    console.log('Studio run confirmed', task, run)
    if (disconnect && cpu) await audit.stop(review)
    const outputIn = (root) =>
      caption ? root.getByTestId('caption-result') : root.locator('img[alt="Browser result"]')
    const result = outputIn(review)
    const failure = review.getByRole('alert')
    // A Vite dependency optimization reload can discard the running worker.
    // Catch that immediately rather than waiting for the inference timeout.
    const waiting = [
      result
        .or(failure)
        .first()
        .waitFor({ timeout: cpu ? 1_200_000 : 5_400_000 }),
    ]
    if (dev)
      waiting.push(
        page.waitForEvent('framenavigated', { predicate: (f) => f === page.mainFrame(), timeout: 0 }).then(() => {
          throw Error('Unexpected dev page reload while running a model')
        }),
      )
    await Promise.race(waiting)
    if (disconnect) {
      assert(await failure.isVisible())
      const alert = await failure.innerText()
      assert.match(alert, cpu ? /Stopped/ : /Download interrupted/i)
      assert.doesNotMatch(alert, /https?:|[?&]Signature=/i)
      await button(review, 'Resume and run').waitFor()
      assert.match(await review.innerText(), /Partial download/)
      assert.equal(await result.count(), 0)
      await snap('interrupted')
      await Promise.all(measurements)
      await audit.finish()
      assert.deepEqual(errors, [])
      assert.equal(report.unmeasured, 0)
      report.interruptionVerified = true
      await writeFile(paths + '/record.json', JSON.stringify(report, null, 2))
      console.log('Verified interruption', task, report.recovery.persistedBytes)
    } else {
      if (await failure.isVisible()) throw Error('Studio execution failed. Inspect the local failure screenshot.')
      report.elapsedMs = Date.now() - start
      const check = async (locator) =>
        locator.evaluate(async (img) => {
          await img.decode()
          const canvas = document.createElement('canvas')
          canvas.width = img.naturalWidth
          canvas.height = img.naturalHeight
          const ctx = canvas.getContext('2d')
          ctx.drawImage(img, 0, 0)
          const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height)
          let min = 255,
            max = 0
          for (let i = 0; i < data.length; i += 4) {
            min = Math.min(min, data[i])
            max = Math.max(max, data[i])
          }
          const sha = await crypto.subtle.digest('SHA-256', data.buffer)
          return {
            width: canvas.width,
            height: canvas.height,
            range: max - min,
            pixels: Array.from(new Uint8Array(sha), (v) => v.toString(16).padStart(2, '0')).join(''),
          }
        })
      const download = async (control) => {
        const [file] = await Promise.all([page.waitForEvent('download'), control.click()])
        return file
      }
      if (caption) {
        const text = await result.innerText()
        assert(text.trim().length > 8 && text.trim() !== instruction, 'Missing caption or echoed prompt')
        const file = await download(button(review, 'Download TXT'))
        assert.match(file.suggestedFilename(), /\.txt$/i)
        assert.equal(await readFile(await file.path(), 'utf8'), text)
        report.result = { text }
      } else {
        report.result = await check(result)
        const expected = depth ? 256 : 512
        assert.equal(report.result.width, expected)
        assert.equal(report.result.height, expected)
        assert(report.result.range > 8, 'Flat image')
      }
      await snap('result')
      await button(review, 'Done').click()
      const canvasResult = outputIn(nodes)
      await canvasResult.waitFor()
      if (caption) assert.equal(await canvasResult.innerText(), report.result.text)
      else assert.deepEqual(await check(canvasResult), report.result)
      if (dev) report.previewVerified = true
      await button(frame, 'Fit workflow in view')
        .and(frame.locator('[aria-busy="true"]'))
        .waitFor({ state: 'hidden' })
      await snap('preview')
      const name = caption ? 'Download TXT' : 'Download PNG'
      const file = await download(nodes.getByRole('link', { name, exact: true }))
      const target = paths + (caption ? '/result.txt' : '/result.png')
      await file.saveAs(target)
      const bytes = await readFile(target)
      if (caption) {
        assert.match(file.suggestedFilename(), /\.txt$/i)
        assert.equal(bytes.toString('utf8'), report.result.text)
        await checkCaptionCache()
      }
      report.sha256 = digest(bytes)
      if (prior) assert.deepEqual(report.result, prior.result, 'Result changed after upgrade')
      const active = frame.locator('[data-workflow-tab-id][data-selected="true"]')
      const id = await active.getAttribute('data-workflow-tab-id')
      assert(id)
      const verifySaved = () =>
        page.waitForFunction((id) => JSON.parse(localStorage.getItem('modiff.website.document.' + id))?.intent === 'saved', id)
      await frame.getByTestId('topbar-save-workflow').click()
      await verifySaved()
      const mine = button(frame, 'My workflows')
      if (!(await mine.isVisible())) await button(frame, 'Workflow library').click()
      await mine.click()
      await frame.getByTestId('saved-workflow-' + id).getByTitle(title, { exact: true }).waitFor()
      await button(frame, 'Workflow library').click()
      if (dev) report.saved = true
      await page.reload()
      await settle()
      if (cpu) {
        await nodes.getByLabel('Source PNG', { exact: true }).waitFor({ state: 'attached' })
        if (caption) await checkCaptionControls()
      } else {
        assert.equal(await prompt.inputValue(), text)
        assert.equal(await size.inputValue(), '512')
        assert.equal(await seed.inputValue(), '821')
      }
      if (dev) report.restored = true
      await inventory(true)
      await verifySaved()
      if (dev) report.listedAfter = true
      await snap('restored')
      console.log('Studio preview and saved workflow verified', report.elapsedMs)
    }
  }
  await Promise.all(measurements)
  await finish?.()
  if (runtimeTest && !interrupt) {
    assert.equal(report.runtimeManifests, cached ? 0 : 1)
    const expected = Array.from({ length: cached ? 0 : 15 }, (_, i) => i)
    if (dropPart) expected.splice(5, 0, 5)
    // Concurrent transfers can finish and retry out of order. Require the
    // exact multiset while retaining observed order in the original receipt.
    const requests = report.runtime.requests.toSorted((a, b) => a - b)
    assert.deepEqual({ ...report.runtime, requests }, { requests: expected, dropped: dropPart, completeFile: 0 })
  }
  assert.deepEqual(errors, [])
  assert.equal(report.unmeasured, 0)
  if (blocked || (cpu && cached)) assert.equal(report.gets + report.heads, 0)
  if (disconnect) assert(report.interruptionVerified)
  else if (blocked || cached) assert.equal(report.weightGets, 0, 'Unexpected weight transfer on restart')
  else if (resume && recovery) {
    await audit.finish()
    assert(report.weightBytes > 0)
  } else if (resume) {
    assert(report.weightBytes > 0 && report.weightBytes < 3_000_000_000)
    assert(report.weightBytes + interrupted.weightBytes > 3_000_000_000)
  } else {
    const minimum = depth ? 20_000_000 : caption ? 200_000_000 : 3_000_000_000
    assert(report.weightBytes > minimum, 'Cold download not measured')
  }
  if (caption && !cached && !disconnect) {
    const root = 'https://huggingface.co/' + model.id + '/resolve/' + model.revision + '/'
    const expected = Object.keys(model.sha256)
      .filter(
        (path) =>
          path.endsWith('.onnx') &&
          !(resume && recovery && interrupted.recovery.saved.some((s) => s.name === path && s.offset === -1)),
      )
      .sort()
    assert.deepEqual(
      [...onnx].sort(),
      expected.map((path) => root + path),
    )
    report.downloadedWeights = expected
  }
  await writeFile(paths + '/record.json', JSON.stringify(report, null, 2))
  console.log('Choose model → Run verified', task, run, report.elapsedMs, report.weightBytes)
} catch (error) {
  await page?.screenshot({ path: paths + '/failure.png' }).catch(() => {})
  await writeFile(paths + '/failure.json', JSON.stringify(report, null, 2))
  throw error
} finally {
  await ctx?.close()
  await server?.close()
}
