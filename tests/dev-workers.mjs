// Force lazy worker imports from the dev server before a release. A Vite
// optimizer restart here would unload the page and discard the first run.
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { browserOptions } from './browser-options.mjs'
import { checkSocket, dev } from './dev-server.mjs'

assert(dev)
const browser = await chromium.launch({ ...browserOptions(), args: ['--disable-gpu'] })
try {
  const context = await browser.newContext({ serviceWorkers: 'block' })
  const errors = []
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (url.origin === dev.origin || ['blob:', 'data:'].includes(url.protocol)) return route.continue()
    errors.push('Unexpected external request during worker initialization')
    return route.abort()
  })
  const page = await context.newPage()
  checkSocket(page, errors)
  page.on('pageerror', () => errors.push('Dev page error'))
  await page.goto(dev.origin + '/app/')
  await page.frameLocator('iframe').getByTestId('task-launcher').waitFor()
  page.on('framenavigated', (frame) => {
    if (frame === page.mainFrame()) errors.push('Unexpected dev reload')
  })
  for (const [path, message] of [
    ['assist/assist', { task: 'depth' }],
    ['generation/runtime', { type: 'stop' }],
    ['media/media', { task: 'unsupported' }],
  ]) {
    const reply = await page.evaluate(async ({ path, message }) => {
      const { default: WorkerModule } = await import('/src/' + path + '.worker.ts?worker')
      const worker = new WorkerModule()
      let timer
      try {
        return await new Promise((resolve, reject) => {
          timer = setTimeout(() => reject(Error('Worker timeout')), 30000)
          worker.onerror = () => reject(Error('Could not initialize ' + path))
          worker.onmessage = ({ data }) => {
            if (!data.progress) resolve(data)
          }
          if (message.task === 'depth') message.image = new Blob([], { type: 'image/png' })
          worker.postMessage(message)
        })
      } finally {
        clearTimeout(timer)
        worker.terminate()
      }
    }, { path, message })
    if (path === 'generation/runtime') assert.deepEqual(reply, { type: 'stopped' })
    else if (path === 'media/media') assert.deepEqual(reply, { error: 'Unsupported media task.', gpu: false })
    else assert.match(reply.error, /could not be decoded/i)
  }
  assert.deepEqual(errors, [])
  console.log('Dev workers initialized without reload, GPU dispatch or remote requests')
} finally {
  await browser.close()
}
