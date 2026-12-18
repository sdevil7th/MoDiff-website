// Exercise the shipped media worker directly, outside the UI. The two
// excluded tasks must be refused even when the caller skips model selection.
import assert from 'node:assert/strict'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { chromium } from 'playwright'
import { preview } from 'vite'
import { browserOptions, buildId } from './browser-options.mjs'
import { hosted, protect, digest } from './private-origin.mjs'
import { isInvite } from './built-edition.mjs'

assert(isInvite, 'Run this only against an invite build')
const [name, ...more] = (await readdir('dist/assets')).filter((file) => /^media\.worker-[\w-]+\.js$/.test(file))
assert(name && !more.length)
const path = '/assets/' + name
const sha256 = digest(await readFile('dist' + path))
let server, browser
try {
  if (!hosted) server = await preview({ preview: { host: '127.0.0.1', port: 0 } })
  const origin = hosted || 'http://127.0.0.1:' + server.httpServer.address().port
  browser = await chromium.launch({ ...browserOptions(), args: ['--disable-gpu'] })
  const ctx = await browser.newContext({ serviceWorkers: 'block' })
  const finish = await protect(ctx, 'invite-worker')
  const errors = []
  await ctx.route('**/*', (route) => {
    const req = route.request()
    if (req.method() === 'GET' && [origin + '/robots.txt', origin + path].includes(req.url()))
      return route.fallback()
    errors.push('Unexpected worker request')
    return route.abort()
  })
  const page = await ctx.newPage()
  await page.goto(origin + '/robots.txt')
  const tasks = ['edit_image', 'multi_image_reference_edit']
  for (const task of tasks) {
    const delivery = page.waitForResponse(origin + path)
    const pending = page.evaluate(async ({ task, path }) => {
      const worker = new Worker(path, { type: 'module' })
      window.testWorker = worker
      let timeout
      try {
        return await new Promise((resolve, reject) => {
          timeout = setTimeout(() => reject(Error('No reply')), 20000)
          worker.onmessage = (event) => resolve(event.data)
          worker.onerror = () => reject(Error('Media worker failed to load'))
          const image = new Blob(['fixture'], { type: 'image/png' })
          worker.postMessage({
            task, prompt: 'Change the sail color', seed: 1,
            images: task === 'edit_image' ? [image] : [image, image],
          })
        })
      } finally {
        clearTimeout(timeout)
      }
    }, { task, path })
    const [reply, bytes] = await Promise.all([pending, delivery.then((response) => response.body())])
    assert.deepEqual(reply, { error: 'Unsupported media task.', gpu: false })
    assert.equal(digest(bytes), sha256)
    await page.evaluate(() => window.testWorker.terminate())
  }
  await finish?.()
  assert.deepEqual(errors, [])
  const result = { build: buildId(), platform: process.platform, browser: browser.version(), origin, sha256, tasks, errors }
  if (hosted) await writeFile('output/private/invite-worker-result.json', JSON.stringify(result, null, 2))
  console.log('Two excluded tasks rejected by packaged worker before setup', sha256)
} finally {
  await browser?.close()
  await server?.close()
}
