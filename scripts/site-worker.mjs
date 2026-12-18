// Package a reviewed release for a private Site. The Site's access policy runs
// before this read-only Worker. Neither visitor data nor model files belong here.
import assert from 'node:assert/strict'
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
  for (const [name, ...data] of entries) {
    files.set('/' + name, data)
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
      const [type, compressed, encoded] = file || files.get('/404.html')
      headers['Content-Type'] = type
      let body = null
      if (request.method !== 'HEAD') {
        // Decode in bounded chunks, including the large ONNX WebAssembly file.
        let offset = 0
        body = new ReadableStream({
          pull(controller) {
            if (offset === encoded.length) return controller.close()
            const part = encoded.slice(offset, offset + 65536)
            offset += part.length
            const binary = atob(part)
            const bytes = new Uint8Array(binary.length)
            for (let i = 0; i < bytes.length; i++) bytes[i] = binary.charCodeAt(i)
            controller.enqueue(bytes)
          },
        })
        // The hosted function can pass through an existing gzip buffer.
        // This keeps the large WASM runtime below buffered response limits.
        const accept = request.headers.get('accept-encoding') || ''
        if (compressed && /(?:^|,)\s*gzip\s*(?:,|$)/i.test(accept)) headers['Content-Encoding'] = 'gzip'
        else if (compressed) body = body.pipeThrough(new DecompressionStream('gzip'))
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
    const compress = zipped.length + 128 < bytes.length
    return [path, type, compress, (compress ? zipped : bytes).toString('base64')]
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
