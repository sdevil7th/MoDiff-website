// Replay a Static Space in sandboxed Chrome. Only local packaged files are served.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { extname } from 'node:path'
import { chromium } from 'playwright'
import { browserOptions } from './browser-options.mjs'

const hub = 'https://huggingface.co'
const unrelated = 'https://unrelated.invalid'
const types = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.webp': 'image/webp',
  '.png': 'image/png',
}
const browser = await chromium.launch(browserOptions())
try {
  for (const site of ['https://sourav-das-modiff.static.hf.space', 'http://127.0.0.1:4963']) {
    const ctx = await browser.newContext({ serviceWorkers: 'block' })
    const errors = []
    await ctx.route('**/*', async (route) => {
      const { origin, pathname } = new URL(route.request().url())
      if (origin === hub || origin === unrelated) {
        const child = pathname === '/nested' ? hub + '/' : site + (pathname === '/studio' ? '/studio/' : '/')
        return route.fulfill({ contentType: 'text/html', body: '<iframe src="' + child + '"></iframe>' })
      }
      if (origin !== site || !/^\/[\w./-]*$/.test(pathname) || pathname.includes('..')) {
        errors.push('Unexpected request')
        return route.abort()
      }
      const file = 'dist' + pathname + (pathname.endsWith('/') ? 'index.html' : '')
      const bytes = await readFile(file)
      return route.fulfill({ body: bytes, contentType: types[extname(file)] || 'application/octet-stream' })
    })
    for (const path of [unrelated + '/', unrelated + '/nested', unrelated + '/studio', site + '/', hub + '/']) {
      const page = await ctx.newPage()
      page.on('pageerror', () => errors.push('Page error on ' + path))
      await page.goto(path)
      const outer = page.mainFrame()
      const app = path === site + '/' ? outer : (path.endsWith('/nested') ? outer.childFrames()[0] : outer).childFrames()[0]
      if (path.startsWith(unrelated)) {
        await app.locator('[data-frame-blocked]').waitFor({ state: 'attached', timeout: 3000 })
        assert.equal(await app.locator('iframe, input, button').count(), 0)
        assert.equal(await app.evaluate(() => Boolean(window.modiffLocalTransport)), false)
      } else {
        const editor = app.frameLocator('iframe')
        await editor.getByTestId('workflow-task-text_to_image').waitFor({ timeout: 15000 })
        assert.equal(await app.locator('input[type="password"]').count(), 0)
      }
      await page.close()
    }
    assert.deepEqual(errors, [])
    await ctx.close()
    console.log('Static Space direct, Hub wrapper, nested Studio and unrelated frame denial verified', site)
  }
} finally {
  await browser.close()
}
