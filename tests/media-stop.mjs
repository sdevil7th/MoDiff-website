// node tests/media-stop.mjs — packaged UI with a simulated media worker.
// This tests cancellation and result ownership only. No inference or model downloads.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright'
import { preview } from 'vite'
import { browserOptions, buildId } from './browser-options.mjs'
import { MEDIA_MODELS } from '../src/media/protocol.ts'

// Ten milliseconds of silence. Distinct late and retry bytes expose stale delivery.
const wav =
  'UklGRnQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YVAAAACAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgA=='
const port = 4986
const origin = 'http://127.0.0.1:' + port
const server = await preview({ preview: { host: '127.0.0.1', port, strictPort: true } })
let browser
try {
  browser = await chromium.launch(browserOptions())
  const page = await browser.newPage({ viewport: { width: 1600, height: 1040 }, serviceWorkers: 'block' })
  page.setDefaultTimeout(15000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('websocket', () => errors.push('Unexpected WebSocket'))
  await page.route('**/*', (route) => {
    const req = route.request()
    const url = new URL(req.url())
    if (url.origin === origin && req.method() === 'GET') return route.continue()
    errors.push('Unexpected request to ' + url.origin)
    return route.abort()
  })
  await page.addInitScript((fixture) => {
    if (window !== window.parent) return
    const workers = []
    const state = (window.mediaTest = {
      inputs: [],
      terminated: [],
      finish(index) {
        const bytes = Uint8Array.fromBase64(fixture)
        if (index === 0) bytes[44] = 1
        // Deliver an already queued message even if Stop has terminated the sender.
        workers[index].onmessage({ data: { result: new Blob([bytes], { type: 'audio/wav' }) } })
      },
    })
    const Original = window.Worker
    window.Worker = class {
      constructor(url, options) {
        if (!new URL(url, location.href).pathname.includes('/media.worker-')) return new Original(url, options)
        this.index = workers.length
        workers.push(this)
      }
      postMessage(input) {
        state.inputs.push(structuredClone(input))
        this.onmessage({ data: { progress: { label: 'Test attempt ' + (this.index + 1) } } })
      }
      terminate() {
        state.terminated.push(this.index)
      }
    }
  }, wav)

  const frame = page.frameLocator('iframe')
  const nodes = frame.locator('.react-flow__node')
  const review = page.getByRole('dialog', { name: 'Run in browser' })
  const button = (root, name) => root.getByRole('button', { name, exact: true })
  const prompt = 'Acoustic guitar with a quiet piano'
  const lyrics = 'Morning light, open skies.'
  const fields = [
    ['Browser prompt', prompt],
    ['Lyrics', lyrics],
    ['Seed', '821'],
  ]
  const field = (name) => nodes.getByLabel(name, { exact: true })
  const run = async (attempt) => {
    for (const [name, value] of fields) assert.equal(await field(name).inputValue(), value)
    await frame.getByTestId('studio-run').click()
    await review.getByText(MEDIA_MODELS.ace.name, { exact: true }).waitFor()
    assert.equal(await page.evaluate(() => window.mediaTest.inputs.length), attempt - 1)
    await button(review, 'Run on device').click()
    await review.getByText('Test attempt ' + attempt, { exact: true }).waitFor()
  }

  await page.goto(origin + '/app/')
  await frame.getByPlaceholder('Search workflows and actions').fill('text to audio')
  await frame.getByTestId('workflow-task-text_to_audio').click()
  await frame.getByTestId('web-readiness').waitFor()
  await button(nodes, 'Choose model').first().click()
  const picker = frame.getByRole('dialog', { name: 'Choose model' })
  await button(picker, 'Browser compatible').click()
  await picker.getByTestId('browser-model').getByText(MEDIA_MODELS.ace.name, { exact: true }).click()
  for (const [name, value] of fields) {
    await field(name).fill(value)
    await field(name).blur()
  }
  await run(1)
  await button(review, 'Stop').click()
  await review.getByRole('alert').filter({ hasText: 'Stopped. Your workflow is unchanged.' }).waitFor()
  assert.deepEqual(await page.evaluate(() => window.mediaTest.terminated), [0])
  await button(review, 'Cancel').click()
  await run(2)
  const inputs = await page.evaluate(() => window.mediaTest.inputs)
  assert.deepEqual(inputs[0], inputs[1])
  assert.equal(inputs[1].task, 'text_to_audio')
  assert.equal(inputs[1].prompt, prompt)
  assert.equal(inputs[1].lyrics, lyrics)
  assert.equal(inputs[1].seed, 821)

  await page.evaluate(() => window.mediaTest.finish(0))
  assert(await button(review, 'Stop').isVisible())
  assert.equal(await review.getByTestId('media-result').count(), 0)
  await page.evaluate(() => window.mediaTest.finish(1))
  await review.getByTestId('media-result').waitFor()
  assert.deepEqual(await page.evaluate(() => window.mediaTest.terminated), [0, 1])
  await button(review, 'Done').click()
  const result = nodes.getByTestId('media-result')
  await result.waitFor()
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    nodes.getByRole('link', { name: 'Download WAV' }).click(),
  ])
  assert.deepEqual(await readFile(await file.path()), Buffer.from(wav, 'base64'))
  await field('Browser prompt').fill('A different recording')
  await field('Browser prompt').blur()
  await result.waitFor({ state: 'detached' })
  assert.deepEqual(errors, [])
  console.log('Simulated media Stop, retry, late response and draft invalidation passed.', buildId())
} finally {
  await browser?.close()
  await server.close()
}
