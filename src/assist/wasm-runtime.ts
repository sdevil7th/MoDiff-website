import { AssistError, type AssistProgress } from './protocol.ts'

const beta = 'https://modiff.sourav-das.in'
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

async function part(url: string, index: number, total: number | undefined, report: Report) {
  for (let attempt = 0; ; attempt++) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 40_000)
    try {
      const response = await fetch(url + '.part/' + index, {
        signal: controller.signal,
        mode: 'same-origin',
        credentials: 'same-origin',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
        cache: 'no-store',
      })
      if (response.status === 401 || response.status === 403)
        throw new AssistError('The browser runtime needs beta access. Reload MoDiff and sign in again.')
      if ([408, 429].includes(response.status) || response.status >= 500) throw new TypeError()
      const position = response.headers.get('X-MoDiff-Part')
      const count = total ?? Number(position?.split('/')[1])
      const digest = response.headers.get('X-MoDiff-SHA256')
      if (
        response.status !== 200 ||
        !response.body ||
        response.headers.get('content-type')?.split(';')[0] !== 'application/octet-stream' ||
        !Number.isInteger(count) ||
        count > 32 ||
        count <= index ||
        position !== index + '/' + count ||
        !digest ||
        !/^[a-f0-9]{64}$/.test(digest)
      )
        throw new AssistError(invalid)
      const bytes = await bounded(response.body, partSize)
      if (!bytes.length || (index + 1 < count && bytes.length !== partSize) || (await sha256(bytes)) !== digest)
        throw new TypeError()
      return { bytes, count }
    } catch (error) {
      if (error instanceof AssistError) throw error
      if (attempt === 2)
        throw new AssistError('Browser runtime download interrupted. Check your connection and try again.')
    } finally {
      clearTimeout(timer)
      controller.abort()
    }
    report({ label: 'Retrying browser runtime part ' + (index + 1) + '…' })
    await new Promise((resolve) => setTimeout(resolve, 500 * (attempt + 1)))
  }
}

// Only the protected beta serves numbered slices of the gzip stream. Stop
// terminates this worker, releasing every part without persisting private data.
export async function hostedRuntime(url: URL, report: Report) {
  if (location.origin !== beta) return
  if (url.href !== beta + url.pathname || !/^\/assets\/ort-wasm-simd-threaded-[\w-]+\.wasm$/.test(url.pathname))
    throw new AssistError(invalid)
  report({ label: 'Loading browser runtime' })
  const first = await part(url.href, 0, undefined, report)
  const parts = [first.bytes]
  for (let i = 1; i < first.count; i++) {
    report({ label: 'Loading browser runtime', fraction: i / first.count })
    const next = await part(url.href, i, first.count, report)
    parts.push(next.bytes)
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
