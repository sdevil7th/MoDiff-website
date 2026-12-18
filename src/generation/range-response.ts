import { generationWeights } from './cache.ts'

// The pinned preview.1 loader reads individual tensors. If any one lookup
// misses, it requests the whole batch again, even across adjacent IDB chunks.
// Its public fetch hook can serve the same bytes without a new model download.
const database = 'bonsai-image-v1'
const maxRange = 256 * 1024 * 1024

// Chromium can fail a burst of concurrent IDB Blob reads. Materialize one
// missed batch at a time, after its transaction closes. A second failure
// must fall back to fetch before returning a response with an unreadable body.
let pending = Promise.resolve()
function materialize(body: Blob, signal?: AbortSignal | null) {
  const bytes = pending.then(async () => {
    signal?.throwIfAborted()
    try {
      return await body.arrayBuffer()
    } catch {
      signal?.throwIfAborted()
      await new Promise((resolve) => setTimeout(resolve, 100))
      signal?.throwIfAborted()
      return body.arrayBuffer()
    }
  })
  pending = bytes.then(
    () => {},
    () => {},
  )
  return bytes
}

function openExisting() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(database)
    let blocked = false
    request.onupgradeneeded = () => request.transaction?.abort()
    request.onblocked = () => {
      blocked = true
      reject(Error('Model storage is busy.'))
    }
    request.onerror = () => reject(request.error)
    request.onsuccess = () => (blocked ? request.result.close() : resolve(request.result))
  })
}

function value<T>(request: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

// IDB returns the keys in ascending [URL, start, exclusive end] order. Only
// fetch payloads after checking that the entire requested span is present.
function spans(keys: IDBValidKey[], url: string, size: number, start: number, end: number) {
  const parts = []
  let cursor = start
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
      b <= cursor ||
      b - a > maxRange
    )
      continue
    if (a > cursor || parts.length >= 64) return
    const until = Math.min(end, b)
    parts.push({ key, length: b - a, from: cursor - a, to: until - a })
    cursor = until
    if (cursor === end) return parts
  }
}

export async function cachedRange(url: string, options: RequestInit) {
  const weight = generationWeights.find((w) => w.url === url)
  if (!weight || (options.method ?? 'GET') !== 'GET' || !options.headers) return
  const match = /^bytes=(\d+)-(\d+)$/i.exec(new Headers(options.headers).get('range') ?? '')
  if (!match) return
  const start = Number(match[1]),
    end = Number(match[2]) + 1
  // Leave all freshness and header probes with the library.
  if (
    start < weight.dataStart ||
    end <= start ||
    end > weight.size ||
    end - start > maxRange ||
    !weight.ranges.some(([a, b]) => start >= a && end <= b)
  )
    return

  const signal = options.signal
  signal?.throwIfAborted()
  let db: IDBDatabase | undefined
  try {
    db = await openExisting()
    signal?.throwIfAborted()
    const tx = db.transaction(['chunks', 'meta'], 'readonly')
    const committed = new Promise<boolean>((resolve) => {
      tx.oncomplete = () => resolve(true)
      tx.onabort = () => resolve(false)
    })
    const store = tx.objectStore('chunks')
    const keys = await value(store.getAllKeys(IDBKeyRange.bound([url], [url, end]), 8192))
    if (keys.length === 8192) return
    const parts = spans(keys, url, weight.size, start, end)
    if (!parts) return
    const meta = await value(tx.objectStore('meta').get(url))
    if (
      meta?.size !== weight.size ||
      meta.dataStart !== weight.dataStart ||
      meta.acceptsRanges !== true ||
      !meta.header ||
      typeof meta.header !== 'object' ||
      Array.isArray(meta.header) ||
      !Object.keys(meta.header).length ||
      (meta.resourceIdentity !== undefined && typeof meta.resourceIdentity !== 'string')
    )
      return
    signal?.throwIfAborted()
    const pieces = await Promise.all(
      parts.map(async ({ key, length, from, to }) => {
        const bytes: unknown = await value(store.get(key))
        if (bytes instanceof Blob && bytes.size === length) return bytes.slice(from, to)
        if (bytes instanceof ArrayBuffer && bytes.byteLength === length)
          return new Uint8Array(bytes, from, to - from)
        throw Error('Incomplete model range.')
      }),
    )
    if (!(await committed)) return
    db.close()
    db = undefined
    signal?.throwIfAborted()
    const body = new Blob(pieces)
    if (body.size !== end - start) return
    const bytes = await materialize(body, signal)
    signal?.throwIfAborted()
    if (bytes.byteLength !== body.size) return
    return new Response(bytes, {
      status: 206,
      headers: {
        'Accept-Ranges': 'bytes',
        'Content-Range': 'bytes ' + start + '-' + (end - 1) + '/' + weight.size,
        'Content-Length': String(body.size),
        'Content-Type': 'application/octet-stream',
      },
    })
  } catch {
    // Storage denial, races with deletion and incomplete entries are misses.
    signal?.throwIfAborted()
  } finally {
    db?.close()
  }
}
