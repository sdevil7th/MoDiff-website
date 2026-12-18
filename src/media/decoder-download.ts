import { type WeightReads } from './cache.ts'
import { DownloadError } from '../generation/download.ts'
import { mediaResources, type MediaKey } from './protocol.ts'

// Exact, adjacent [start, end) requests from preview.1 for the pinned decoder
// snapshots. Keep probes and the sparse tail with the library. Never read gaps,
// build a second persistent cache, or speculate on a partial/restarted profile.
const boundaries = {
  wan: [
    21768, 19013268, 34943124, 50869908, 66800148, 82726932, 98656788, 114583572,
    130513428, 146440212, 168567060, 192756756, 208683540, 224613396, 240540180,
    262666260, 287226900, 293203092,
  ],
  ace: [40536, 46680, 83932760, 100730456, 117524056, 134324824, 158986840, 168868700],
}

export function decoderDownload(key: MediaKey, reads: WeightReads | undefined, lifetime: AbortSignal) {
  if (key !== 'wan' && key !== 'ace') return
  const files = mediaResources(key).weights
  if (!files.every((file) => reads?.get(file)?.length === 0)) return
  const decoder = files.at(-1)!
  const edges = boundaries[key]
  const pending = new Map<string, Promise<{ response: Response } | { error: unknown }>>()
  let started = false
  let stopped = false
  let next = 1

  function preload(request: typeof fetch) {
    if (started || stopped || lifetime.aborted) return
    started = true
    async function load(range: string) {
      const signal = AbortSignal.any([lifetime, AbortSignal.timeout(90_000)])
      const source = await request(decoder, { headers: { Range: range }, signal })
      if (source.status !== 206) {
        stopped = true
        return source
      }
      // The approved fetch path validates the range and caps the body length.
      // Blob keeps these transient bytes out of the JS tensor heap.
      if (!source.body) throw new DownloadError('range')
      const body = await source.blob()
      const result = new Response(body, { status: 206, headers: source.headers })
      Object.defineProperties(result, { url: { value: source.url }, redirected: { value: source.redirected } })
      return result
    }
    async function stream() {
      while (!stopped && !lifetime.aborted && next < edges.length) {
        const range = 'bytes=' + edges[next - 1] + '-' + (edges[next++] - 1)
        const entry = load(range).then(
          (response) => ({ response }),
          (error: unknown) => {
            stopped = true
            return { error }
          },
        )
        pending.set(range, entry)
        await entry
      }
    }
    // Two outstanding requests at most. Stop adding work once decoding starts.
    void stream()
    void stream()
  }

  function take(url: string, range: string, signal: AbortSignal) {
    if (url !== decoder) return
    stopped = true
    const entry = pending.get(range)
    return entry?.then((result) => {
      // The loader can retry a timed-out read before our transfer finishes.
      // Only the first still-active consumer gets to claim the response.
      signal.throwIfAborted()
      if (pending.get(range) !== entry) return
      pending.delete(range)
      if ('error' in result) {
        // A background read may have stalled minutes ago. Let the normal
        // demand path try again, except for invalid ranges, denial or throttling.
        const { error } = result
        if ((error instanceof DownloadError && error.kind === 'network') ||
            (error instanceof Error && error.name === 'TimeoutError')) return
        throw error
      }
      return result.response
    })
  }
  return { preload, take }
}
