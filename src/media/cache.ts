import { mediaResources, type MediaKey } from './protocol.ts'

const resources = 'resource-cache-v1'
const dbName = (url: string) => (url.endsWith('.gguf') ? 'gguf-cache-v1' : 'safetensors-cache-v1')
const range = (url: string) => IDBKeyRange.bound([url], [url, [], []])
const stamp = (key: MediaKey) => new URL('/.modiff-media-cache/preview-1/' + key, location.origin).href

function request<T>(r: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => reject(r.error)
  })
}

// Never create the library's databases during inventory or removal.
async function existing<T>(url: string, write: boolean, fn: (tx: IDBTransaction) => Promise<T>) {
  const name = dbName(url)
  if (!(await indexedDB.databases()).some((item) => item.name === name)) return
  const open = indexedDB.open(name)
  open.onupgradeneeded = () => open.transaction?.abort()
  const db = await request(open)
  try {
    const tx = db.transaction(['meta', 'chunks'], write ? 'readwrite' : 'readonly')
    const finished = new Promise<boolean>((resolve) => {
      tx.oncomplete = () => resolve(true)
      tx.onabort = () => resolve(false)
    })
    const result = await fn(tx)
    if (!(await finished)) throw Error('Model storage changed.')
    return result
  } finally {
    db.close()
  }
}

type Span = [number, number]
const maxSize = 20_000_000_000
export function coverage(keys: IDBValidKey[], url: string, size: number) {
  const spans: Span[] = []
  if (!Number.isSafeInteger(size) || size <= 0 || size > maxSize || keys.length >= 8192) return spans
  for (const key of keys) {
    if (!Array.isArray(key) || key.length !== 3 || key[0] !== url) continue
    const [, a, b] = key
    if (
      typeof a !== 'number' ||
      typeof b !== 'number' ||
      !Number.isSafeInteger(a) ||
      !Number.isSafeInteger(b) ||
      a < 0 ||
      b > size ||
      b <= a
    )
      continue
    const last = spans.at(-1)
    if (last && a <= last[1]) last[1] = Math.max(last[1], b)
    else spans.push([a, b])
  }
  return spans
}

export type WeightReads = Map<string, Span[]>

// preview.1 reads cached tensors without calling fetch. Keep their initial
// coverage too, including chunks left by a cancelled or quota-limited run.
export async function beginMediaCache(key: MediaKey) {
  const reads: WeightReads = new Map()
  await Promise.all(
    mediaResources(key).weights.map(async (url) => {
      const keys = await existing(url, false, (tx) =>
        request(tx.objectStore('chunks').getAllKeys(range(url), 8192)),
      )
      if (keys && keys.length >= 8192) throw Error('Too many weight ranges to verify.')
      reads.set(url, coverage(keys ?? [], url, maxSize))
    }),
  )
  return reads
}

// Only stamp sparse coverage after a successful run if every required range
// survived. The library can finish inference despite a failed IDB write.
async function inspect(key: MediaKey, record?: WeightReads) {
  const { configs, weights } = mediaResources(key)
  const cache = (await caches.has(resources)) ? await caches.open(resources) : undefined
  const available = new Set(((await cache?.keys()) ?? []).map((r) => r.url))
  if (record) await cache?.delete(stamp(key))
  let present = configs.some((url) => available.has(url))
  let savedBytes = 0
  const parts = await Promise.all(
    weights.map((url) =>
      existing(url, false, async (tx) => {
        const [meta, keys] = await Promise.all([
          request(tx.objectStore('meta').get(url)),
          request(tx.objectStore('chunks').getAllKeys(range(url), 8192)),
        ])
        if (meta || keys.length) present = true
        if (!(meta?.header || meta?.headerBytes)) return
        const spans = coverage(keys, url, meta.size)
        if (!spans.length) return
        for (const [a,b] of spans) savedBytes += b - a
        // The GGUF loader grows a contiguous metadata buffer from offset
        // zero. Its last probe can overlap the first tensor. Exempt only the
        // reads that assembled that buffer, never a later tensor inside it.
        const ggufEnd = url.endsWith('.gguf') && ArrayBuffer.isView(meta.headerBytes)
          ? meta.headerBytes.byteLength
          : 0
        let probeEnd = 0
        const headerEnd =
          meta.header && Number.isSafeInteger(meta.dataStart) && meta.dataStart <= meta.size
            ? meta.dataStart
            : 0
        if (
          record &&
          !record.get(url)?.every(([start, end]) => {
            if (start === probeEnd && end <= ggufEnd && ggufEnd <= meta.size) {
              probeEnd = end
              return true
            }
            return end <= headerEnd || spans.some(([a, b]) => a <= start && b >= end)
          })
        )
          return
        return { url, size: meta.size, spans }
      }),
    ),
  )
  let cached = false
  if (cache && parts.every(Boolean) && configs.every((url) => available.has(url))) {
    const hash = await crypto.subtle.digest(
      'SHA-256',
      // Earlier ACE receipts could omit the direct reads below. Keep all
      // existing chunks for repair and leave Wan/Qwen receipts unchanged.
      new TextEncoder().encode(JSON.stringify(key === 'ace' ? { version: 2, configs, parts } : { configs, parts })),
    )
    const id = stamp(key)
    if (record) await cache.put(id, new Response(hash))
    const receipt = await cache.match(id)
    if (receipt) {
      const bytes = await receipt.arrayBuffer()
      cached = bytes.byteLength === 32 && new Uint8Array(hash).every((v, i) => v === new Uint8Array(bytes)[i])
    }
  }
  return {
    cached,
    savedBytes,
    removable: present || available.has(stamp(key)),
    status: cached ? 'Weights in cache' : present ? 'Partial download' : 'Download required',
  }
}

export async function readMediaCache(key: MediaKey) {
  try {
    return await inspect(key)
  } catch {
    return { cached: false, removable: false, status: 'Storage unavailable' }
  }
}
export async function recordMediaCache(key: MediaKey, reads: WeightReads) {
  await inspect(key, reads)
}
export async function removeMedia(key: MediaKey) {
  const { configs, weights } = mediaResources(key)
  if (globalThis.caches && (await caches.has(resources))) {
    const cache = await caches.open(resources)
    await Promise.all([stamp(key), ...configs].map((url) => cache.delete(url)))
  }
  if (globalThis.indexedDB)
    for (const url of weights)
      await existing(url, true, async (tx) => {
        await Promise.all([
          request(tx.objectStore('chunks').delete(range(url))),
          request(tx.objectStore('meta').delete(url)),
        ])
      })
}

// In preview.1 SafeTensors.tensorByteRange bypasses writeTensor. ACE uses
// that path for BF16 token rows, silence and three convolution parameters.
// GGUF.tensorByteRange (Wan and Qwen) already uses the library's cache.
const aceWeights = new Set(mediaResources('ace').weights)
type DirectRange = { start: number; end: number; size: number }
type Tensor = { dtype: string; shape: number[]; data_offsets: number[] }

function directRange(
  url: string,
  start: number,
  end: number,
  { size, dataStart, header }: { size: number; dataStart: number; header: Record<string, Tensor> },
): DirectRange | undefined {
  if (
    !aceWeights.has(url) || !header || end - start > 8 * 1024 * 1024 ||
    !Number.isSafeInteger(size) || end > size || size > maxSize ||
    !Number.isSafeInteger(dataStart) || dataStart < 8 || start < dataStart
  ) return
  const names = url.includes('/text_encoder/')
    ? ['embed_tokens.weight']
    : url.includes('/condition_encoder/')
      ? ['silence_latent']
      : url.includes('/transformer/')
        ? ['proj_in_conv.weight', 'proj_out_conv.weight', 'proj_out_conv.bias']
        : []
  for (const name of names) {
    const tensor = header[name]
    if (tensor?.dtype !== 'BF16' || !Array.isArray(tensor.data_offsets)) continue
    const [a, b] = tensor.data_offsets
    if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b) || a < 0 || b > size - dataStart) continue
    if (name === 'embed_tokens.weight') {
      const [rows, width] = tensor.shape ?? []
      const length = end - start
      const offset = start - dataStart - a
      if (length !== width * 2 || rows * length !== b - a || offset < 0 || offset % length || end > dataStart + b)
        continue
    } else if (start !== dataStart + a || end !== dataStart + b) continue
    return { start, end, size }
  }
}

// Bound the body even when the CDN does not expose Content-Range through
// CORS. Preserve the original response and its signed redirect for the loader.
export async function retainDirectRange(url: string, slice: DirectRange, response: Response, signal: AbortSignal) {
  const { start, end, size } = slice
  const range = response.headers.get('content-range')
  const length = response.headers.get('content-length')
  const invalid = new Error('The model host returned an incomplete or unexpected byte range.')
  if (
    !response.body ||
    (range !== null && range !== 'bytes ' + start + '-' + (end - 1) + '/' + size) ||
    (length !== null && Number(length) !== end - start)
  ) {
    await response.body?.cancel()
    throw invalid
  }
  const reader = response.clone().body!.getReader()
  const bytes = new Uint8Array(end - start)
  let offset = 0
  try {
    for (;;) {
      signal.throwIfAborted()
      const { value, done } = await reader.read()
      if (done) break
      if (value.length > bytes.length - offset) throw invalid
      bytes.set(value, offset)
      offset += value.length
    }
    if (offset !== bytes.length) throw invalid
  } catch (error) {
    await Promise.allSettled([reader.cancel(), response.body.cancel()])
    throw error
  }
  // A denied write leaves the receipt incomplete, without losing inference.
  await existing(url, true, async (tx) => {
    const meta = await request(tx.objectStore('meta').get(url))
    if (meta?.size === size && directRange(url, start, end, meta))
      await request(tx.objectStore('chunks').put(bytes.buffer, [url, start, end]))
  }).catch(() => {})
  signal.throwIfAborted()
}

// Chromium can fail concurrent reads of IDB Blobs. Retry a missed range
// serially after closing its transaction, preserving the upstream range API.
let queue = Promise.resolve()
export async function localRange(url: string, start: number, end: number, signal: AbortSignal) {
  if (start < 1 || end <= start || end > maxSize || end - start > 256 * 1024 * 1024) return
  const result = queue.then(async () => {
    signal.throwIfAborted()
    const part = await existing(url, false, async (tx) => {
      const store = tx.objectStore('chunks')
      const [meta, keys] = await Promise.all([
        request(tx.objectStore('meta').get(url)),
        request(store.getAllKeys(range(url), 8192)),
      ])
      if (!(meta?.header || meta?.headerBytes)) return
      if (!coverage(keys, url, meta.size).some(([a, b]) => a <= start && b >= end))
        return directRange(url, start, end, meta)
      let pos = start
      const pieces: Promise<BlobPart>[] = []
      for (const key of keys) {
        if (pos === end) break
        if (!Array.isArray(key) || key.length !== 3 || key[0] !== url) continue
        const [, a, b] = key
        if (
          typeof a !== 'number' ||
          typeof b !== 'number' ||
          !Number.isSafeInteger(a) ||
          !Number.isSafeInteger(b) ||
          a < 0 ||
          a > pos ||
          b <= pos ||
          b > meta.size
        )
          continue
        const from = pos - a,
          to = Math.min(end, b) - a
        pieces.push(
          request(store.get(key)).then((value) => {
            if (value instanceof ArrayBuffer && value.byteLength === b - a)
              return new Uint8Array(value, from, to - from)
            if (value instanceof Blob && value.size === b - a) return value.slice(from, to)
            throw Error('Incomplete local weight.')
          }),
        )
        pos = Math.min(end, b)
      }
      const blob = new Blob(await Promise.all(pieces))
      if (blob.size === end - start) return { blob, size: meta.size }
    })
    if (!part || !('blob' in part)) return part
    signal.throwIfAborted()
    const bytes = await part.blob.arrayBuffer().catch(async () => {
      await new Promise((resolve) => setTimeout(resolve, 100))
      signal.throwIfAborted()
      return part.blob.arrayBuffer()
    })
    return new Response(bytes, {
      status: 206,
      headers: {
        'Accept-Ranges': 'bytes',
        'Content-Range': 'bytes ' + start + '-' + (end - 1) + '/' + part.size,
        'Content-Length': String(bytes.byteLength),
      },
    })
  })
  queue = result.then(
    () => {},
    () => {},
  )
  return result.catch(() => {
    signal.throwIfAborted()
    return undefined
  })
}
