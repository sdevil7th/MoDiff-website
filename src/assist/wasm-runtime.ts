import { AssistError, type AssistProgress } from './protocol.ts'

// Only the release packages and their loopback rehearsals serve verified pieces.
const spaces = new Set(['https://sourav-das-modiff.static.hf.space', 'http://127.0.0.1:4963'])
const packaged = new Set(['https://modiff.sourav-das.in', 'http://127.0.0.1:4962', ...spaces])
// Match the entire HTTPS authority. No userinfo, port or lookalike suffix.
const spaceCdn = /^https:\/\/(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+cdn\.hf\.co\//
const partSize = 256 * 1024
const runtimeSize = 14_264_838
// Same reviewed ONNX Runtime Web binary checked at build time by scripts/verify.mjs.
const runtimeDigest = '06ba057753da3847e4c24f02d91ab133455b0817c69a44993a9a53a2146df9e3'
const invalid = 'The browser runtime failed verification. Reload MoDiff and try again.'
type Report = (progress: AssistProgress) => void

async function sha256(bytes: Uint8Array<ArrayBuffer>) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  return Array.from(digest, (n) => n.toString(16).padStart(2, '0')).join('')
}

// Enforce the limit while reading, including on decompressed data. Transport
// Content-Length can be absent or refer to an additional layer of compression.
async function bounded(stream: ReadableStream<Uint8Array>, limit: number) {
  const reader = stream.getReader()
  const bytes = new Uint8Array(limit)
  let offset = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) return bytes.subarray(0, offset)
      if (value.byteLength > limit - offset) throw new AssistError(invalid)
      bytes.set(value, offset)
      offset += value.byteLength
    }
  } catch (error) {
    await reader.cancel().catch(() => {})
    throw error
  }
}

async function part(url: string, index: number, report: Report, hashes?: string[]) {
  // Static Spaces may redirect large files to signed CDN links. Only numbered
  // pieces have an expected digest from the same-origin release manifest.
  const allowCdn = hashes !== undefined && spaces.has(location.origin)
  const target = url + '.part/' + (hashes ? index : 'manifest.json')
  for (let attempt = 0; ; attempt++) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 40_000)
    try {
      const response = await fetch(target, {
        signal: controller.signal,
        mode: allowCdn ? 'cors' : 'same-origin',
        credentials: 'omit',
        redirect: allowCdn ? 'follow' : 'error',
        referrerPolicy: 'no-referrer',
        cache: 'no-store',
      })
      if (response.redirected) {
        if (!allowCdn || !spaceCdn.test(response.url)) throw new AssistError(invalid)
      } else if (response.url && response.url !== target) throw new AssistError(invalid)
      if (response.status === 401 || response.status === 403)
        throw new AssistError('MoDiff could not load the browser runtime. Reload the page and try again.')
      if ([408, 429].includes(response.status) || response.status >= 500) throw new TypeError()
      if (response.status !== 200 || !response.body || response.headers.get('content-type')?.startsWith('text/html'))
        throw new AssistError(invalid)
      if (!hashes) return await bounded(response.body, 4096)
      const position = response.headers.get('X-MoDiff-Part')
      const digest = response.headers.get('X-MoDiff-SHA256')
      if (position !== null && position !== index + '/' + hashes.length) throw new AssistError(invalid)
      if (digest !== null && !/^[a-f0-9]{64}$/.test(digest)) throw new AssistError(invalid)
      const bytes = await bounded(response.body, partSize)
      if (!bytes.length || (index + 1 < hashes.length && bytes.length !== partSize) ||
          (digest !== null && hashes[index] !== digest) || (await sha256(bytes)) !== hashes[index])
        throw new TypeError()
      return bytes
    } catch (error) {
      if (error instanceof AssistError) throw error
      if (attempt === 2)
        throw new AssistError('Browser runtime download interrupted. Check your connection and try again.')
    } finally {
      clearTimeout(timer)
      controller.abort()
    }
    report({ label: hashes ? 'Retrying browser runtime part ' + (index + 1) + '…' : 'Retrying runtime manifest…' })
    await new Promise((resolve) => setTimeout(resolve, 500 * (attempt + 1)))
  }
}

// Public hosts serve numbered slices of the gzip stream. Stop
// terminates this worker, releasing every part without persisting private data.
export async function hostedRuntime(url: URL, report: Report) {
  if (!packaged.has(location.origin)) return
  if (url.href !== location.origin + url.pathname || !/^\/assets\/ort-wasm-simd-threaded-[\w-]+\.wasm$/.test(url.pathname))
    throw new AssistError(invalid)
  report({ label: 'Loading browser runtime' })
  // A small static manifest also works on hosts without custom response headers.
  const raw = await part(url.href, 0, report)
  let hashes: unknown
  try {
    hashes = JSON.parse(new TextDecoder().decode(raw))
  } catch {
    throw new AssistError(invalid)
  }
  if (!Array.isArray(hashes) || hashes.length < 1 || hashes.length > 32 ||
      !hashes.every((h) => typeof h === 'string' && /^[a-f0-9]{64}$/.test(h))) throw new AssistError(invalid)
  const parts = []
  for (let i = 0; i < hashes.length; i++) {
    report({ label: 'Loading browser runtime', fraction: i / hashes.length })
    parts.push(await part(url.href, i, report, hashes))
  }
  // Per-part digests detect interrupted transfers. Only the independent
  // release pin below can authorize an executable binary.
  try {
    const stream = new Blob(parts).stream().pipeThrough(new DecompressionStream('gzip'))
    const binary = await bounded(stream, runtimeSize)
    if (binary.length === runtimeSize && (await sha256(binary)) === runtimeDigest) return binary
  } catch {
    // Never forward decompression errors or untrusted bytes to the UI.
  }
  throw new AssistError(invalid)
}
