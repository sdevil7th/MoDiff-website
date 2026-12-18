import { build, preview } from 'vite'
import { chromium } from 'playwright'
import fs from 'node:fs/promises'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { createHash } from 'node:crypto'
import sharp from 'sharp'

if (!process.argv.includes('--live'))
  throw Error('Opt in with --live only on an idle WebGPU device with room for a 4.4 GB download.')
const root = resolve('output/upscale')
const dir = root + '/site'
const port = 4806
const base = 'http://127.0.0.1:' + port
await build({
  configFile: false,
  publicDir: false,
  worker: { format: 'es' },
  build: {
    target: 'es2022',
    outDir: dir,
    rollupOptions: {
      input: resolve('src/upscale/index.ts'),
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
const image = await sharp(sample).resize(256, 256).png().toBuffer()
await fs.writeFile(root + '/input.png', image)
const server = await preview({
  configFile: false,
  build: { outDir: dir },
  preview: {
    host: '127.0.0.1',
    port,
    strictPort: true,
    headers: {
      'Content-Security-Policy':
        "default-src 'none'; script-src 'self'; connect-src 'self' https://huggingface.co https://*.hf.co; worker-src 'self' blob:; img-src 'self' blob: data:",
    },
  },
})
const errors = []
let context
try {
  context = await chromium.launchPersistentContext(root + '/chrome', {
    channel: 'chrome',
    headless: true,
    chromiumSandbox: true,
  })
  const page = await context.newPage()
  page.on('console', (m) => {
    if (m.type() !== 'warning')
      console.log(
        m
          .text()
          .replace(/https?:\/\/[^ ]+/g, '[URL]')
          .slice(0, 220),
      )
  })
  page.on('pageerror', (e) => errors.push(e.message.slice(0, 140)))
  context.on('request', (req) => {
    const url = new URL(req.url())
    if (url.origin === base || url.protocol === 'data:') return
    if (
      !['GET', 'HEAD', 'OPTIONS'].includes(req.method()) ||
      url.protocol !== 'https:' ||
      !(url.hostname === 'huggingface.co' || url.hostname.endsWith('.hf.co'))
    )
      errors.push('Unexpected outbound request')
  })
  await page.goto(base)
  const result = await page.evaluate(async (data) => {
    const { runUpscale } = await import('/helper.js')
    const image = new Blob([Uint8Array.from(atob(data), (v) => v.charCodeAt(0))], { type: 'image/png' })
    const start = performance.now()
    let last = -Infinity
    const out = await runUpscale({
      image,
      factor: 2,
      signal: AbortSignal.timeout(900000),
      onProgress: ({ label, fraction }) => {
        if (!fraction || performance.now() - last > 8000) {
          last = performance.now()
          console.log(label, fraction, Math.round((last - start) / 1000) + 's')
        }
      },
    })
    const elapsedMs = Math.round(performance.now() - start)
    const bytes = new Uint8Array(await out.image.arrayBuffer())
    return { elapsedMs, width: out.width, height: out.height, base64: bytes.toBase64() }
  }, image.toString('base64'))
  const bytes = Buffer.from(result.base64, 'base64')
  delete result.base64
  await fs.writeFile(root + '/upscaled.png', bytes)
  const stats = await sharp(bytes).stats()
  const actual = await sharp(bytes).metadata()
  assert.deepEqual([actual.width, actual.height, result.width, result.height], [512, 512, 512, 512])
  assert(stats.channels[0].stdev > 10)
  const report = { ...result, sha256: createHash('sha256').update(bytes).digest('hex'), errors }
  console.log(report)
  await fs.writeFile(root + '/results.json', JSON.stringify(report, null, 2))
  assert.deepEqual(errors, [])
} finally {
  await context?.close()
  server.httpServer.close()
}
