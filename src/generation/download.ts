// The library consumes weight streams incrementally and owns the durable
// tensor cache. Retry a lost stream at the first byte not yet delivered.
// Keep the original redirect identity for the library's cache validation.
const messages = {
  network: 'Download interrupted. Check your connection and try again in this browser.',
  range:
    'Download interrupted. The model host returned an unexpected byte range. Try again on a connection that supports range requests.',
  busy: 'Download interrupted. The model host is busy. Wait a moment before trying again.',
  storage: 'The browser could not save the model. Free up storage for this site and try again.',
}
export class DownloadError extends Error {
  readonly kind: keyof typeof messages
  constructor(kind: keyof typeof messages) {
    super(messages[kind])
    this.kind = kind
  }
}

export function downloadMessage(error: unknown) {
  if (error instanceof DownloadError) return error.message
  if (!(error instanceof Error)) return
  if (error.name === 'QuotaExceededError') return messages.storage
  // Diffusers preview.1 reports exhausted range stalls as TimeoutError.
  if (error.name === 'TimeoutError' && /stalled|delivered nothing/i.test(error.message)) return messages.network
  if (
    /failed to fetch|fetch failed|networkerror|network error|timed? ?out|timeout|body stream.*(failed|error)/i.test(
      error.message,
    )
  )
    return messages.network
}

function pause(ms: number, signal: AbortSignal) {
  signal.throwIfAborted()
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', abort)
      resolve()
    }, ms)
    function abort() {
      clearTimeout(timer)
      reject(signal.reason)
    }
    signal.addEventListener('abort', abort, { once: true })
  })
}

// Both callbacks use the same approved file and validate any new redirect.
// A signed URL may expire. Continuations always start at the pinned origin.
export async function fetchDownload(
  signal: AbortSignal,
  initial: () => Promise<Response>,
  range?: { start: number; end: number; resume: (offset: number, signal: AbortSignal) => Promise<Response> },
) {
  let retries = 0
  async function retry(active: AbortSignal, kind: 'network' | 'busy' | 'range') {
    active.throwIfAborted()
    if (retries >= 2) throw new DownloadError(kind)
    await pause(500 * ++retries, active)
  }
  async function attempt(get: () => Promise<Response>, active: AbortSignal) {
    for (;;) {
      active.throwIfAborted()
      let response: Response
      try {
        response = await get()
      } catch (error) {
        active.throwIfAborted()
        if (!(error instanceof TypeError)) throw error
        await retry(active, 'network')
        continue
      }
      if (response.status === 429) {
        await response.body?.cancel()
        throw new DownloadError('busy')
      }
      if (range && response.status === 416) {
        await response.body?.cancel()
        throw new DownloadError('range')
      }
      if (![408, 500, 502, 503, 504].includes(response.status)) return response
      await response.body?.cancel()
      await retry(active, 'busy')
    }
  }
  const first = await attempt(initial, signal)
  if (!range || first.status !== 206 || !first.body) return first

  const { start, end, resume } = range
  let cursor = start
  let total: number | undefined
  function open(response: Response) {
    const length = response.headers.get('content-length')
    const content = response.headers.get('content-range')
    // CORS does not always expose Content-Range. Still enforce the byte
    // budget on the stream and validate every visible range and file size.
    const match = content?.match(/^bytes (\d+)-(\d+)\/(\d+)$/i)
    const size = Number(match?.[3])
    if (
      response.status !== 206 ||
      !response.body ||
      (length !== null && Number(length) !== end - cursor) ||
      (content !== null &&
        (!match ||
          Number(match[1]) !== cursor ||
          Number(match[2]) !== end - 1 ||
          !Number.isSafeInteger(size) ||
          size < end ||
          (total !== undefined && total !== size)))
    ) {
      void response.body?.cancel().catch(() => {})
      throw new DownloadError('range')
    }
    if (match) total = size
    return response.body.getReader()
  }
  let reader = open(first)
  const cancelled = new AbortController()
  const active = AbortSignal.any([signal, cancelled.signal])
  const stream = new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        for (;;) {
          active.throwIfAborted()
          const part = await reader.read().catch(() => undefined)
          active.throwIfAborted()
          if (part && !part.done) {
            if (cursor + part.value.length > end) {
              void reader.cancel().catch(() => {})
              throw new DownloadError('range')
            }
            cursor += part.value.length
            controller.enqueue(part.value)
            return
          }
          if (cursor === end) {
            controller.close()
            return
          }
          await retry(active, part?.done ? 'range' : 'network')
          reader = open(await attempt(() => resume(cursor, active), active))
        }
      },
      cancel(reason) {
        cancelled.abort()
        return reader.cancel(reason)
      },
    },
    { highWaterMark: 0 },
  )
  const result = new Response(stream, { status: 206, headers: first.headers })
  Object.defineProperties(result, { url: { value: first.url }, redirected: { value: first.redirected } })
  return result
}
