import { hubAccess, HubAccessError } from '../hub-access.ts'
import {
  ASSIST_MODELS,
  AssistError,
  cacheName,
  partSize,
  type AssistTask,
  type AssistProgress,
} from './protocol.ts'

const invalidRange = 'Download interrupted. The model host returned an unexpected byte range. Retry the download.'

async function sha256(blob: Blob) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()))
  return Array.from(digest, (v) => v.toString(16).padStart(2, '0')).join('')
}

// Stream the original GET once. A Stop terminates the worker immediately,
// so each complete ONNX part must be durable before we read the next part.
async function read(
  response: Response,
  limit: number,
  progress: (n: number) => void,
  prefix: Blob[] = [],
  save?: (start: number, part: Blob) => Promise<void>,
) {
  if (!response.body) throw new TypeError('Missing download body.')
  const reader = response.body.getReader()
  const parts = [...prefix]
  let loaded = prefix.length * partSize
  let pieces: Uint8Array<ArrayBuffer>[] = []
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (loaded + value.length > limit) throw new AssistError('The model file exceeded its expected size.')
      for (let i = 0; i < value.length;) {
        const n = Math.min(value.length - i, partSize - (loaded % partSize))
        pieces.push(value.subarray(i, i + n))
        loaded += n
        i += n
        if (save && loaded % partSize === 0) {
          const part = new Blob(pieces)
          await save(loaded - partSize, part)
          parts.push(part)
          pieces = []
        }
      }
      progress(loaded)
    }
    return new Blob([...parts, ...pieces])
  } catch (error) {
    await reader.cancel().catch(() => {})
    throw error
  }
}

// These keys are local to one task, file and immutable revision. They never
// satisfy the complete-file inventory and are never sent to the model host.
function staging(cache: Cache, url: URL, limit: number, onFailure: () => void) {
  const key = (start: number) => url.href + '?modiff-part=' + start
  let writable = true
  return {
    async prefix() {
      const parts: Blob[] = []
      for (let start = 0; start + partSize <= limit; start += partSize) {
        const saved = await cache.match(key(start)).catch(onFailure)
        if (!saved) break
        try {
          const part = await read(saved, partSize, () => {})
          if (part.size !== partSize || (await sha256(part)) !== saved.headers.get('X-Modiff-SHA256')) break
          parts.push(part)
        } catch {
          break
        }
      }
      return parts
    },
    async save(start: number, part: Blob) {
      if (!writable) return
      const headers = { 'Content-Length': String(partSize), 'X-Modiff-SHA256': await sha256(part) }
      await cache.put(key(start), new Response(part, { headers })).catch(() => {
        // Retain whatever prefix did fit and let verified inference continue.
        writable = false
        onFailure()
      })
    },
    async clear() {
      const saved = await cache.keys(url, { ignoreSearch: true }).catch(() => [])
      const keys = new Set(saved.map((r) => r.url))
      for (let start = 0; start + partSize <= limit; start += partSize) {
        if (keys.has(key(start))) await cache.delete(key(start)).catch(() => {})
      }
    },
  }
}

function checkResponse(response: Response, start: number, limit: number) {
  if (response.redirected) {
    const final = new URL(response.url)
    if (
      final.protocol !== 'https:' ||
      final.username ||
      final.password ||
      !(final.hostname === 'huggingface.co' || final.hostname.endsWith('.hf.co'))
    )
      throw Error('Unexpected model host.')
  }
  if (response.status === 200) return
  if (response.status === 206 && start) {
    // Some CDNs hide Content-Range from browser JS. The final SHA-256
    // remains mandatory even when neither length header is exposed.
    const range = response.headers.get('Content-Range')
    const length = response.headers.get('Content-Length')
    const match = range?.match(/^bytes (\d+)-(\d+)\/(\d+)$/)
    if (range !== null && (!match || Number(match[1]) !== start || Number(match[2]) + 1 !== Number(match[3])))
      throw new AssistError(invalidRange)
    const total = match ? Number(match[3]) : length !== null ? start + Number(length) : undefined
    if (
      total !== undefined &&
      (!Number.isSafeInteger(total) ||
        total > limit ||
        total <= start ||
        (length !== null && total - start !== Number(length)))
    )
      throw new AssistError(invalidRange)
    return total
  }
  if (response.status === 408 || response.status >= 500) throw new TypeError('Temporary download error.')
  if (response.status === 429) throw new AssistError('Download interrupted. The model host is busy. Retry later.')
  if (response.status === 206 || response.status === 416) throw new AssistError(invalidRange)
  throw new AssistError('Model file unavailable (HTTP ' + response.status + '). Retry later.')
}

function backoff(delay: number, signal?: AbortSignal | null) {
  return new Promise<void>((resolve, reject) => {
    const abort = () => {
      clearTimeout(timer)
      reject(signal!.reason)
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', abort)
      resolve()
    }, delay)
    signal?.addEventListener('abort', abort, { once: true })
  })
}

// All remote bytes are data from reviewed files inside one immutable revision.
// Validate cached responses the same way as network responses.
export function checkpointFetch(task: AssistTask, report: (progress: AssistProgress) => void) {
  const access = hubAccess()
  const model = ASSIST_MODELS[task]
  const root = 'https://huggingface.co/' + model.id + '/resolve/' + model.revision + '/'
  const totals = new Map<string, number>()
  let storageIssue = false
  function warn() {
    if (!storageIssue) report({ label: 'Browser storage unavailable. Free space to save download progress.' })
    storageIssue = true
  }
  const storage = Promise.resolve()
    .then(() => globalThis.caches?.open(cacheName(task)) ?? warn())
    .catch(warn)
  let sent = 0

  return async function download(input: string | URL, init?: RequestInit) {
    const url = new URL(input)
    const file = url.href.slice(root.length)
    const signal = init?.signal
    signal?.throwIfAborted()
    if (!url.href.startsWith(root) || (init?.method ?? 'GET') !== 'GET' || url.hash || url.search)
      throw Error('Unapproved download.')
    // Transformers checks for optional processor files. Unlisted files are absent.
    if (!Object.hasOwn(model.sha256, file)) return new Response(null, { status: 404 })
    const cache = await storage
    const weight = file.endsWith('.onnx')
    // The pinned TrOCR tokenizer is 4,494,727 bytes. Other JSON limits stay unchanged.
    const limit = weight ? model.sizeBytes : task === 'ocr' && file === 'tokenizer.json' ? 4_494_727 : 4_000_000
    const parts = weight && cache ? staging(cache, url, limit, warn) : undefined
    function progress(loaded: number) {
      signal?.throwIfAborted()
      totals.set(file, loaded)
      if (performance.now() - sent > 120) {
        sent = performance.now()
        const sum = [...totals.values()].reduce((n, k) => n + k, 0)
        report({ label: 'Loading ' + model.name, fraction: Math.min(1, sum / model.sizeBytes) })
      }
    }
    function result(blob: Blob) {
      return new Response(blob, {
        headers: {
          'Content-Length': String(blob.size),
          'Content-Type': weight ? 'application/octet-stream' : 'application/json',
        },
      })
    }
    const cached = cache && (await cache.match(url).catch(warn))
    if (cache && cached) {
      try {
        const blob = await read(cached, limit, progress)
        if ((await sha256(blob)) === model.sha256[file]) {
          signal?.throwIfAborted()
          return result(blob)
        }
      } catch {
        signal?.throwIfAborted()
      }
      await cache.delete(url).catch(warn)
    }
    for (let i = 0; ; i++) {
      const prefix = (await parts?.prefix()) ?? []
      const start = prefix.length * partSize
      signal?.throwIfAborted()
      if (start) report({ label: 'Resuming ' + model.name + ' from ' + start / 1048576 + ' MiB' })
      let source: Response | undefined
      try {
        source = await access.request(fetch, url, {
          credentials: 'omit',
          referrerPolicy: 'no-referrer',
          signal,
          headers: start ? { Range: 'bytes=' + start + '-' } : undefined,
        })
        // A stale prefix (or stopping exactly on the last complete part)
        // must not leave all subsequent retries stuck on the same 416.
        if (start && source.status === 416) await parts?.clear()
        const expected = checkResponse(source, start, limit)
        if (start && source.status === 200) {
          report({ label: 'Resume unavailable. Restarting this file.' })
          prefix.length = 0
        }
        const blob = await read(source, expected ?? limit, progress, prefix, parts?.save)
        if (expected !== undefined && blob.size !== expected) throw new TypeError('Incomplete range.')
        if (weight && source.status === 200 && blob.size < Number(source.headers.get('Content-Length')))
          throw new TypeError('Incomplete download.')
        if ((await sha256(blob)) !== model.sha256[file]) {
          await parts?.clear()
          throw new AssistError('The model download failed its integrity check. Retry to replace this file.')
        }
        signal?.throwIfAborted()
        if (cache) {
          try {
            await cache.put(url, result(blob))
            await parts?.clear()
          } catch {
            warn()
          }
        }
        signal?.throwIfAborted()
        return result(blob)
      } catch (error) {
        if (source?.body && !source.body.locked) await source.body.cancel().catch(() => {})
        signal?.throwIfAborted()
        if (error instanceof HubAccessError) throw new AssistError(error.message)
        if (!(error instanceof TypeError)) throw error
        if (i === 2)
          throw new AssistError(
            storageIssue
              ? 'Download interrupted. Check your connection and free browser storage before retrying.'
              : 'Download interrupted. Check your connection and retry. Saved parts will be reused.',
          )
        report({ label: 'Download interrupted. Retrying ' + model.name + '…' })
        await backoff(700 * (i + 1), signal)
      }
    }
  }
}
