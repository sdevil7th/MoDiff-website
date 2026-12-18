// Package a reviewed release for a private Site. The Site's access policy runs
// before this read-only Worker. Neither visitor data nor model files belong here.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import { readFileSync, writeFileSync } from 'node:fs'
import { extname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { audit } from './release.mjs'
import { pageHeaders, studioHeaders } from './headers.ts'

const mime = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.wasm': 'application/wasm',
  '.json': 'application/json',
  '.xml': 'application/xml',
  '.txt': 'text/plain',
  '.md': 'text/plain',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.bin': 'application/octet-stream',
}

// Serialized with its inputs. No filesystem, origin fetch, or user-selected
// backing store exists at runtime. Only declared paths and aliases resolve.
function makeWorker(entries, page, studio) {
  const files = new Map()
  for (const data of entries) {
    const { name, chunks, hashes } = data
    files.set('/' + name, data)
    // Derive only the known part URLs. Each part uses the same bytes as
    // the ordinary response and is opaque until all parts are reassembled.
    hashes?.forEach((hash, index) => {
      files.set('/' + name + '.part/' + index, {
        type: 'application/octet-stream',
        chunks: [chunks[index]],
        headers: { 'X-MoDiff-Part': index + '/' + chunks.length, 'X-MoDiff-SHA256': hash },
      })
    })
    if (name === '404.html') files.set('/404', data)
    if (name === 'index.html' || name.endsWith('/index.html')) {
      const dir = '/' + name.slice(0, -'index.html'.length)
      files.set(dir, data)
      if (dir !== '/') files.set(dir.slice(0, -1), data)
    }
  }
  return {
    fetch(request) {
      const path = new URL(request.url).pathname
      const headers = {
        ...(path === '/studio' || path.startsWith('/studio/') ? studio : page),
        'Cache-Control': 'private, no-store, no-transform',
        'X-Frame-Options': 'SAMEORIGIN',
      }
      if (!['GET', 'HEAD'].includes(request.method)) {
        return new Response(null, { status: 405, headers: { ...headers, Allow: 'GET, HEAD' } })
      }
      const file = files.get(path)
      const { type, compressed, chunks } = file || files.get('/404.html')
      headers['Content-Type'] = type
      Object.assign(headers, file?.headers)
      // Preserve positive gzip offers with quality weights, including on HEAD.
      // An individual part is never a complete gzip stream.
      const accept = request.headers.get('accept-encoding') || ''
      const gzip = compressed && accept.split(',').some((entry) => {
        const match = /^gzip(?:\s*;\s*q=(0(?:\.\d{0,3})?|1(?:\.0{0,3})?))?$/i.exec(entry.trim())
        return match && Number(match[1] ?? 1) > 0
      })
      if (gzip) headers['Content-Encoding'] = 'gzip'
      let body = null
      if (request.method !== 'HEAD') {
        // Decode in bounded chunks, including the large ONNX WebAssembly file.
        let index = 0
        body = new ReadableStream({
          pull(controller) {
            if (index === chunks.length) return controller.close()
            const binary = atob(chunks[index++])
            const bytes = new Uint8Array(binary.length)
            for (let i = 0; i < bytes.length; i++) bytes[i] = binary.charCodeAt(i)
            controller.enqueue(bytes)
          },
        })
        if (compressed && !gzip) body = body.pipeThrough(new DecompressionStream('gzip'))
      }
      return new Response(body, { status: file ? 200 : 404, headers })
    },
  }
}

export function bundle(root, manifest, expectedEdition) {
  assert(['invite', 'owner'].includes(expectedEdition), 'Specify invite or owner before packaging')
  assert.equal(manifest.edition, expectedEdition, 'Wrong release edition for target site')
  assert.deepEqual(audit(root), manifest, 'Release differs from the reviewed manifest')
  const files = manifest.files.map(({ path }) => {
    const type = ['_headers', 'studio/LICENSE'].includes(path) ? 'text/plain' : mime[extname(path)]
    assert.equal(typeof type, 'string', 'Missing MIME type for ' + path)
    const bytes = readFileSync(join(root, path))
    const zipped = gzipSync(bytes, { level: 9 })
    const runtime = type === 'application/wasm'
    const compressed = runtime || zipped.length + 128 < bytes.length
    const payload = compressed ? zipped : bytes
    const size = runtime ? 256 * 1024 : 48 * 1024
    const chunks = []
    const hashes = runtime ? [] : undefined
    for (let start = 0; start < payload.length; start += size) {
      const slice = payload.subarray(start, start + size)
      chunks.push(slice.toString('base64'))
      hashes?.push(createHash('sha256').update(slice).digest('hex'))
    }
    if (runtime) assert(chunks.length <= 32, 'WASM exceeds the browser download limit')
    return { name: path, type, compressed, chunks, hashes }
  })
  const module = [
    '// MoDiff Web ' + manifest.version + ' ' + manifest.build,
    makeWorker.toString(),
    'export default makeWorker(',
    JSON.stringify(files) + ',',
    JSON.stringify(pageHeaders) + ',',
    JSON.stringify(studioHeaders) + ')',
    '',
  ].join('\n')
  assert(Buffer.byteLength(module) < 64 * 1024 ** 2, 'Worker exceeds the size budget')
  return module
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [, , edition, root, receipt, output] = process.argv
  assert(process.argv.length === 6 && root && receipt && output,
    'Usage: node scripts/site-worker.mjs <invite|owner> <site directory> <manifest> <new module path>')
  const source = bundle(root, JSON.parse(readFileSync(receipt, 'utf8')), edition)
  writeFileSync(output, source, { flag: 'wx' })
  console.log('Packaged', edition, 'Worker', Buffer.byteLength(source), 'bytes')
}
