// Optional native integration test. Run from the built website with a paired
// MoDiff checkout and working Python environment. No app connects to the other.
// node tests/handoff.mjs                  uses the bundled Pine Lake illustration
// node tests/handoff.mjs --slow           delays the Studio registry to test cold starts
// node tests/handoff.mjs --previous-output  reuses a verified local Bonsai run
import fs from 'node:fs'
import path from 'node:path'
import { once } from 'node:events'
import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { preview } from 'vite'
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { desktopImport } from './handoff-desktop.mjs'
import { hosted, protect, applicationBody, blockedInline } from './private-origin.mjs'

const revision = 'e24fabb9abdc4d865858c9772d10907180585821'
const root = path.resolve('output/handoff')
const paired = path.resolve('../MoDiff')
const python = path.join(paired, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python')
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
const fileHash = (file) => hash(fs.readFileSync(file))
const web = hosted || 'http://127.0.0.1:4812'
const previous = process.argv.includes('--previous-output')
const slow = process.argv.includes('--slow')
assert(fs.existsSync(python), 'Prepare the paired MoDiff environment first.')
assert(fs.existsSync('dist/app/index.html'), 'Build MoDiff Web before running this check.')
fs.mkdirSync(root, { recursive: true })
assert.equal(fs.realpathSync(root), root)
const output = fs.mkdtempSync(path.join(root, 'run-'))
console.log('Evidence', output)
const filename = (name) => path.join(output, name)
const store = (name, record) => fs.writeFileSync(filename(name + '.json'), JSON.stringify(record, null, 2))
const errors = []
const served = new Map()
let delayedRegistry = false
let finishPrivateSite
const button = (page, name) => page.getByRole('button', { name, exact: true })
const download = async (page, target, name) => {
  const [file] = await Promise.all([page.waitForEvent('download'), target.click()])
  await file.saveAs(filename(name))
  return fs.readFileSync(filename(name))
}

async function pageFor(browser, base) {
  const context = await browser.newContext({
    viewport: { width: 1600, height: 1050 },
    acceptDownloads: true,
    serviceWorkers: 'block',
  })
  if (base === web) finishPrivateSite = await protect(context, 'desktop')
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url())
    if (slow && url.href === web + '/studio/nodes.bin') {
      delayedRegistry = true
      await new Promise((resolve) => setTimeout(resolve, 900))
    }
    if (url.origin === base || ['blob:', 'data:'].includes(url.protocol)) return route.fallback()
    errors.push('Unexpected origin ' + url.origin + url.pathname)
    return route.abort()
  })
  if (base === web)
    await context.routeWebSocket('**/*', (socket) => {
      errors.push('Browser draft attempted a WebSocket')
      return socket.close()
    })
  const page = await context.newPage()
  page.setDefaultTimeout(20000)
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (msg) => {
    if (msg.type() === 'error' && !(base === web && blockedInline(msg.text()))) errors.push(msg.text())
  })
  page.on('response', (response) => {
    if (base === web) served.set(new URL(response.url()).pathname, response)
    if (!response.ok() && response.status() !== 304) errors.push(response.status() + ' ' + response.url())
  })
  return page
}

async function exportDraft(page) {
  const response = await page.goto(web + '/playground/')
  const shell = await response.body()
  assert.equal(hash(hosted ? applicationBody(shell) : shell), fileHash('dist/playground/index.html'))
  if (previous) {
    const local = 'output/playwright/live/bonsai-821.png'
    assert.equal(fileHash(local), JSON.parse(fs.readFileSync('output/playwright/live/record.json')).sha256)
    const [choice] = await Promise.all([page.waitForEvent('filechooser'), button(page, 'Open PNG').click()])
    await choice.setFiles(local)
    await page.locator('.hero[src^="blob:"]').waitFor()
  }
  const plain = await download(page, button(page, 'Download PNG'), 'source.png')
  const toast = page.locator('.toast').filter({ hasNotText: 'PNG download requested.' })
  if (previous) assert.equal(hash(plain), fileHash('output/playwright/live/bonsai-821.png'))
  await button(page, 'Use in Studio').click()
  const studio = page.frameLocator('iframe')
  const preview = studio.locator('.react-flow__node img[src^="blob:"]').first()
  assert.match(await toast.innerText(), /Image added to a new workflow/)
  await preview.waitFor()
  assert.equal(delayedRegistry, slow)
  for (const label of ['Resize Width', 'Resize Height']) {
    const input = studio.getByRole('textbox', { name: label, exact: true })
    await input.fill('512')
    await input.press('Tab')
    assert.equal(await input.inputValue(), '512')
  }
  await page.screenshot({ path: filename('web.png') })
  await button(page, 'Export draft').click()
  const data = await download(page, button(page, 'Download workflow'), 'workflow.json')
  const pkg = JSON.parse(data)
  assert.equal(pkg.manifest.packageType, 'modiff-workflow-share')
  assert.equal(pkg.apiGraph, null)
  assert.equal(pkg.latestOutput, null)
  assert.deepEqual(
    pkg.graph.nodes.map((n) => n.data.action),
    ['Load', 'ProcessImage', 'Preview'],
  )
  assert.equal(pkg.graph.edges.length, 2)
  assert.deepEqual(pkg.graph.nodes[0].data.params.file.value, [])
  assert(
    !/blob:|@data\/images\/web-|hf_[A-Za-z\d]{24}/.test(data.toString()),
    'A browser-only reference leaked into the package',
  )
  if (!(await button(page, 'PNG with draft').isVisible())) await button(page, 'Export draft').click()
  const opt = page.getByRole('checkbox', { name: /Include workflow details/ })
  assert.equal(await opt.isChecked(), false)
  assert(await button(page, 'PNG with draft').isDisabled())
  await opt.check()
  const png = await download(page, button(page, 'PNG with draft'), 'workflow.png')
  const key = Buffer.from('modiff.workflow\0')
  const pos = png.indexOf(key)
  assert(pos > 8)
  const length = png.readUInt32BE(pos - 8)
  const embedded = JSON.parse(Buffer.from(png.subarray(pos + key.length, pos + length).toString(), 'base64'))
  assert.deepEqual(embedded.graph, pkg.graph)
  assert.equal(embedded.apiGraph, null)
  assert.equal(hash(Buffer.concat([png.subarray(0, pos - 8), png.subarray(pos + length + 4)])), hash(plain))
  console.log('Verified native JSON plus opt-in workflow PNG, matching graph and unchanged PNG bytes')
  return pkg
}

async function run() {
  const app = filename('app')
  const scratch = filename('temp')
  fs.mkdirSync(scratch)
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) =>
      /^(SYSTEMROOT|windir|ComSpec|PATH|PATHEXT|SystemDrive|ProgramData|ProgramFiles|ProgramFiles\(x86\)|ProgramW6432|NUMBER_OF_PROCESSORS|PROCESSOR_ARCHITECTURE|LANG|LC_ALL|LD_LIBRARY_PATH)$/i.test(
        key,
      ),
    ),
  )
  Object.assign(env, {
    USERPROFILE: scratch,
    HOME: scratch,
    APPDATA: scratch,
    LOCALAPPDATA: scratch,
    TEMP: scratch,
    TMP: scratch,
    HF_HOME: path.join(scratch, 'hf'),
    HF_HUB_OFFLINE: '1',
    HF_HUB_DISABLE_TELEMETRY: '1',
    TRANSFORMERS_OFFLINE: '1',
    TORCH_HOME: path.join(scratch, 'torch'),
    DO_NOT_TRACK: '1',
  })
  const site = !hosted && (await preview({ preview: { host: '127.0.0.1', port: 4812, strictPort: true } }))
  let server, ended, browser, page
  try {
    const clean = Object.fromEntries(
      Object.entries(process.env).filter(
        ([key]) => !/HF_|TOKEN|KEY|CREDENTIAL|PASSWORD|SECRET|AUTH|GITHUB|^GH_/i.test(key),
      ),
    )
    browser = await chromium.launch({
      channel: process.env.PLAYWRIGHT_CHANNEL || 'chrome',
      chromiumSandbox: true,
      env: clean,
    })
    page = await pageFor(browser, web)
    const pkg = await exportDraft(page)
    await finishPrivateSite?.()
    const runtime = {}
    for (const file of [
      '/studio/index.html',
      '/studio/offline.js',
      '/studio/assets/index.js',
      '/studio/nodes.bin',
    ]) {
      const source = served.get(file) ?? (file === '/studio/index.html' && served.get('/studio/'))
      assert(source, 'Studio did not load ' + file)
      const bytes = await source.body()
      runtime[file] = hash(hosted && file.endsWith('.html') ? applicationBody(bytes) : bytes)
      assert.equal(runtime[file], fileHash('dist' + file))
    }
    await page.context().close()
    fs.mkdirSync(app)
    execFileSync('git', ['-C', paired, 'archive', '--format=tar', '--output=' + filename('archive.tar'), revision])
    execFileSync('tar', ['-xf', filename('archive.tar'), '-C', app])
    fs.unlinkSync(filename('archive.tar'))
    server = spawn(python, ['-IBu', '-X', 'utf8', path.resolve('tests/handoff.py')], {
      cwd: app,
      env,
      windowsHide: true,
    })
    ended = once(server, 'close')
    const log = (chunk) => fs.appendFileSync(filename('desktop.log'), chunk)
    server.stdout.on('data', log)
    server.stderr.on('data', log)
    const port = await new Promise((resolve, reject) => {
      server.stdout.on('data', (data) => {
        const ready = /Node UX test backend ready on (\d+)/.exec(data)
        if (ready) resolve(Number(ready[1]))
      })
      server.on('close', () => reject(Error('Desktop exited. See desktop.log.')))
      setTimeout(() => reject(Error('Desktop did not become ready')), 90000).unref()
    })
    const base = 'http://127.0.0.1:' + port
    const record = {
      revision,
      desktopIndex: fileHash(path.join(app, 'web/index.html')),
      websiteIndex: fileHash('dist/index.html'),
      runtime,
      browserVersion: browser.version(),
      channel: process.env.PLAYWRIGHT_CHANNEL || 'chrome',
      delayedRegistry,
      source: previous ? 'previous Bonsai run' : 'bundled Pine Lake image',
      sourceHash: fileHash(filename('source.png')),
      jsonHash: fileHash(filename('workflow.json')),
      pngHash: fileHash(filename('workflow.png')),
      runs: [],
    }
    for (const kind of ['json', 'png']) {
      page = await pageFor(browser, base)
      const run = await desktopImport({
        kind,
        page,
        base,
        app,
        record,
        button,
        download,
        filename,
        fileHash,
        hash,
        pkg,
        store,
      })
      record.runs.push(run)
      store('summary', record)
      // Navigate away to let desktop close the WebSocket normally. Keep this
      // profile's HTTP pool alive until the backend has drained its clients.
      // Closing Chromium immediately can reset the Windows asyncio transport.
      await page.goto('about:blank')
    }
    assert.deepEqual(errors, [])
    assert.equal(record.runs[0].outputHash, record.runs[1].outputHash)
    if (previous)
      assert.equal(record.runs[0].outputHash, '627b452775b393c6819e88bc6ddb57c7aa67ac4158d653e562feb3d473390bf3')
    console.log('PASS', record)
  } catch (error) {
    if (page && !page.isClosed()) {
      fs.writeFileSync(filename('error.txt'), await page.locator('body').ariaSnapshot())
      await page.screenshot({ path: filename('error.png') })
    }
    throw error
  } finally {
    store('errors', errors)
    if (site) await site.close()
    try {
      if (page && !page.isClosed() && page.url() !== 'about:blank') await page.goto('about:blank').catch(() => {})
      if (server && server.exitCode === null) server.stdin.end('stop\n')
      if (ended) assert.equal((await ended)[0], 0)
    } finally {
      await browser?.close()
    }
  }
}
await run()
