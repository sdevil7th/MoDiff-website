/** Verify the real browser APIs on loopback with an isolated model cache.
 * Requires Chrome and explicit --live. Optionally supply --speech with a
 * <=30 second WAV at output/assist/voice.wav containing synthetic speech. */
import { build, preview } from 'vite'
import { chromium } from 'playwright'
import fs from 'node:fs/promises'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import models from '../src/assist/models.json' with { type: 'json' }
import { cacheName, cachedFiles } from '../src/assist/protocol.ts'

if (!process.argv.includes('--live')) throw Error('Pass --live for model downloads and local inference.')
const vision = process.argv.includes('--vision')
const root = resolve(vision ? 'output/v03/vision' : 'output/assist')
const dir = root + '/site'
const port = vision ? 4837 : 4804
const base = 'http://127.0.0.1:' + port
await build({
  configFile: false,
  publicDir: false,
  resolve: { alias: { 'onnxruntime-web/webgpu': 'onnxruntime-web/wasm' } },
  worker: { format: 'es' },
  build: {
    target: 'es2022',
    outDir: dir,
    rollupOptions: {
      input: resolve('src/assist/index.ts'),
      preserveEntrySignatures: 'strict',
      output: { entryFileNames: 'helper.js' },
    },
  },
})
await fs.writeFile(
  dir + '/index.html',
  '<!doctype html><meta charset=utf-8><link rel="icon" href="data:,"><title>Local test</title>',
)
const sample = process.argv.includes('--generated')
  ? 'output/playwright/live/bonsai-821.png'
  : 'public/gallery/fox-preview.webp'
const image = await fs.readFile(sample)
const speech = process.argv.includes('--speech') ? await fs.readFile('output/assist/voice.wav') : null
const server = await preview({
  configFile: false,
  build: { outDir: dir },
  preview: {
    host: '127.0.0.1',
    port,
    strictPort: true,
    headers: {
      'Content-Security-Policy':
        "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self' https://huggingface.co https://*.hf.co; worker-src 'self' blob:; img-src 'self' blob: data:",
    },
  },
})
const args = process.argv.filter((k) => Object.hasOwn(models, k))
const tasks = args.length
  ? args
  : vision
    ? ['detect', 'segment', 'ocr']
    : ['depth', 'caption', 'suggest', ...(speech ? ['transcribe'] : [])]
const offline = process.argv.includes('--cached')
const errors = []
const reports = {}
let context
try {
  context = await chromium.launchPersistentContext(root + '/chrome', {
    channel: 'chrome',
    headless: true,
    chromiumSandbox: true,
  })
  const page = await context.newPage()
  page.on('console', (m) => {
    if (m.type() === 'error')
      errors.push(
        m
          .text()
          .replace(/https?:\/\/[^ ]+/g, '[URL]')
          .slice(0, 240),
      )
  })
  if (offline) await page.route('https://**/*', (route) => route.abort())
  page.on('pageerror', (e) => errors.push(e.message.slice(0, 140)))
  context.on('request', (req) => {
    const url = new URL(req.url())
    if (url.origin === base || url.protocol === 'data:') return
    if (offline) errors.push('Cached run attempted a model download.')
    if (
      req.method() !== 'GET' ||
      url.protocol !== 'https:' ||
      !(url.hostname === 'huggingface.co' || url.hostname.endsWith('.hf.co'))
    )
      errors.push('Unexpected outbound request')
  })
  await page.goto(base)
  for (const task of tasks) {
    console.log('Running', task)
    const result = await page.evaluate(
      async ({ task, data, mime }) => {
        const { runAssist } = await import('/helper.js')
        const asBlob = () => new Blob([Uint8Array.from(atob(data), (v) => v.charCodeAt(0))], { type: mime })
        const job =
          task === 'transcribe'
            ? { audio: asBlob() }
            : task === 'suggest'
              ? { text: 'A red sailboat on an alpine lake at sunset.' }
              : { image: asBlob() }
        if (task === 'ocr') {
          const canvas = document.createElement('canvas')
          canvas.width = 520
          canvas.height = 110
          const ctx = canvas.getContext('2d')
          ctx.fillStyle = 'white'
          ctx.fillRect(0, 0, canvas.width, canvas.height)
          ctx.font = '64px cursive'
          ctx.fillStyle = 'black'
          ctx.fillText('A blue lake', 24, 78, 470)
          job.image = await new Promise((resolve) => canvas.toBlob(resolve))
        }
        let steps = 0
        try {
          const start = performance.now()
          const out = await runAssist({ task, ...job, onProgress: () => steps++ })
          const elapsedMs = Math.round(performance.now() - start)
          if (out.image) {
            const bytes = new Uint8Array(await out.image.arrayBuffer())
            const bitmap = await createImageBitmap(out.image)
            const width = bitmap.width,
              height = bitmap.height
            if (out.mask) {
              const matte = await createImageBitmap(out.mask)
              if (matte.width !== width || matte.height !== height) throw Error('Mask shape mismatch.')
              const ctx = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true })
              const pixels = (img) => {
                ctx.drawImage(img, 0, 0)
                return ctx.getImageData(0, 0, width, height).data
              }
              const cutout = pixels(bitmap)
              const alpha = pixels(matte)
              let bright = 0,
                dark = 0
              for (let i = 0; i < alpha.length; i += 4) {
                const a = alpha[i]
                if (alpha[i + 1] !== a || alpha[i + 2] !== a || alpha[i + 3] !== 255 || cutout[i + 3] !== a)
                  throw Error('Grayscale mask does not match PNG transparency.')
                if (a < 32) dark++
                if (a > 224) bright++
              }
              matte.close()
              if (!bright || !dark) throw Error('No foreground or background in the test sample.')
            }
            bitmap.close()
            const mask = out.mask && new Uint8Array(await out.mask.arrayBuffer()).toBase64()
            return { elapsedMs, width, height, steps, text: out.text, base64: bytes.toBase64(), mask }
          }
          return { elapsedMs, steps, text: out.text }
        } catch (e) {
          return { error: e.message }
        }
      },
      {
        task,
        data: (task === 'transcribe' ? speech : image).toString('base64'),
        mime: task === 'transcribe' ? 'audio/wav' : sample.endsWith('.png') ? 'image/png' : 'image/webp',
      },
    )
    if (result.base64) {
      await fs.writeFile(root + '/' + task + '.png', Buffer.from(result.base64, 'base64'))
      delete result.base64
    }
    if (result.mask) {
      await fs.writeFile(root + '/mask.png', Buffer.from(result.mask, 'base64'))
      delete result.mask
      result.maskSaved = true
    }
    const keys = await page.evaluate(
      async (key) => (await (await caches.open(key)).keys()).map((req) => req.url),
      cacheName(task),
    )
    result.storage = cachedFiles(task, keys)
    if (result.storage !== 'Cached on device') errors.push('Expected complete cache for ' + task)
    if (task === 'detect' && process.argv.includes('--generated') && !result.text?.includes('boat'))
      errors.push('The sailboat was not detected.')
    reports[task] = result
    console.log(task, result)
    await fs.writeFile(root + (offline ? '/cached.json' : '/results.json'), JSON.stringify(reports, null, 2))
    if (!(
      result.steps &&
      result.elapsedMs &&
      (task === 'depth' || task === 'detect' || task === 'segment'
        ? result.width > 0 && result.height > 0
        : result.text?.trim()) &&
      (task !== 'segment' || result.maskSaved)
    ))
      errors.push(task + ' did not return a result.')
  }
  assert.deepEqual(errors, [])
} finally {
  await context?.close()
  server.httpServer.close()
}
