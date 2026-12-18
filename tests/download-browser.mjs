// Exercise an actual broken HTTP response in Chrome, including browsers
// without WebGPU. Loopback fixtures carry deterministic bytes, no weights.
import { createServer } from 'node:http'
import { once } from 'node:events'
import { stripTypeScriptTypes } from 'node:module'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { browserOptions } from './browser-options.mjs'
import { digest } from './private-origin.mjs'

const data = Buffer.alloc(2 * 1024 * 1024)
for (let i = 0; i < data.length; i++) data[i] = i % 251
const split = 655393
const source = await readFile(new URL('../src/generation/download.ts', import.meta.url), 'utf8')
const module = stripTypeScriptTypes(source)
const ranges = []
const server = createServer((req, res) => {
  if (req.method !== 'GET') {
    res.writeHead(405)
    res.end()
    return
  }
  if (req.url === '/') {
    res.writeHead(200, { 'Content-Type': 'text/html' })
    return res.end('<!doctype html><link rel="icon" href="data:,">')
  }
  if (req.url === '/download.js') {
    res.writeHead(200, { 'Content-Type': 'text/javascript' })
    return res.end(module)
  }
  const match = /^bytes=(\d+)-(\d+)$/.exec(req.headers.range ?? '')
  if (!match || Number(match[2]) !== data.length - 1 || !['/drop', '/500', '/416'].includes(req.url)) {
    res.writeHead(404)
    res.end()
    return
  }
  const start = Number(match[1])
  ranges.push([req.url, start])
  if (req.url !== '/drop') {
    res.writeHead(Number(req.url.slice(1)))
    res.end()
    return
  }
  res.writeHead(206, {
    'Content-Length': data.length - start,
    'Content-Range': 'bytes ' + start + '-' + (data.length - 1) + '/' + data.length,
    'Cache-Control': 'no-store',
  })
  if (start === 0) {
    // Ensure headers and some of the body reach the reader before failure.
    res.write(data.subarray(0, split), () => setTimeout(() => res.destroy(), 150))
  } else res.end(data.subarray(start))
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
let browser
try {
  browser = await chromium.launch({ ...browserOptions(), headless: true })
  const page = await browser.newPage()
  const origin = 'http://127.0.0.1:' + server.address().port
  const errors = []
  page.on('pageerror', (e) => errors.push(e.name))
  page.on('request', (r) => {
    if (new URL(r.url()).origin !== origin) errors.push('Unexpected origin')
  })
  await page.goto(origin)
  const result = await page.evaluate(async (length) => {
    const { fetchDownload, downloadMessage } = await import('/download.js')
    const bytes = async (path) => {
      const { signal } = new AbortController()
      const get = (i, signal) =>
        fetch(path, { signal, credentials: 'omit', headers: { Range: 'bytes=' + i + '-' + (length - 1) } })
      const response = await fetchDownload(signal, () => get(0, signal), { start: 0, end: length, resume: get })
      return response.arrayBuffer()
    }
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', await bytes('/drop'))).toHex()
    const messages = []
    for (const path of ['/500', '/416']) {
      try {
        await bytes(path)
      } catch (e) {
        messages.push(downloadMessage(e))
      }
    }
    const timeout = new DOMException(
      'Range 0-8 of https://example.invalid/?signature=private stalled 3 times',
      'TimeoutError',
    )
    messages.push(downloadMessage(timeout))
    return { digest, messages }
  }, data.length)
  assert.equal(result.digest, digest(data))
  assert.deepEqual(ranges, [
    ['/drop', 0],
    ['/drop', split],
    ['/500', 0],
    ['/500', 0],
    ['/500', 0],
    ['/416', 0],
  ])
  assert.equal(result.messages.length, 3)
  assert.match(result.messages[0], /host is busy/)
  assert.match(result.messages[1], /unexpected byte range/)
  assert.match(result.messages[2], /Download interrupted/)
  assert.doesNotMatch(result.messages.join(' '), /signature|private|https:|GPU/)
  assert.deepEqual(errors, [])
  console.log(
    JSON.stringify({
      platform: process.platform,
      browser: browser.version(),
      source: digest(Buffer.from(source)),
      ranges,
      ...result,
    }),
  )
} finally {
  await browser?.close()
  server.close()
  server.closeAllConnections()
}
