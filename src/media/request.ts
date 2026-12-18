import { hubAccess } from '../hub-access.ts'
import { DownloadError, fetchDownload } from '../generation/download.ts'
import { mediaResources, type MediaKey } from './protocol.ts'
import { localRange, retainDirectRange, type WeightReads } from './cache.ts'
import { decoderDownload } from './decoder-download.ts'

// The standard preview.1 pipelines use global fetch, scoped here to a
// disposable module worker. Optional index discovery is resolved from this
// revision's manifest. Signed URLs and authorization stay outside the pipeline.
export function mediaFetch(
  key: MediaKey,
  lifetime: AbortSignal,
  network: typeof fetch,
  reads?: WeightReads,
) {
  const access = hubAccess()
  const decoder = decoderDownload(key, reads, lifetime)
  const { configs, weights } = mediaResources(key)
  const approved = new Set([...configs, ...weights])
  const signed = new Map<string, string>()
  const manifests = new Map<string, { rfilename: string }[]>()
  for (const url of approved) {
    const [owner, repo, , revision, ...path] = new URL(url).pathname.slice(1).split('/')
    const api = 'https://huggingface.co/api/models/' + owner + '/' + repo + '/revision/' + revision
    const entries = manifests.get(api) ?? []
    entries.push({ rfilename: path.join('/') })
    manifests.set(api, entries)
  }
  async function request(input: RequestInfo | URL, init: RequestInit = {}, ahead = false): Promise<Response> {
    lifetime.throwIfAborted()
    const req = input instanceof Request ? input : undefined
    const url = new URL(input instanceof Request ? input.url : input)
    const method = init.method ?? req?.method ?? 'GET'
    const headers = new Headers(init.headers ?? req?.headers)
    if (!['HEAD', 'GET'].includes(method) || headers.has('Authorization') || url.username || url.password)
      throw Error('Unsupported model request.')
    const manifest = manifests.get(url.href)
    if (manifest) return Response.json({ siblings: manifest })
    const source = signed.get(url.href) ?? url.href
    const kernel =
      /^https:\/\/huggingface\.co\/kernels\/webgpu-kernels\/[\w.-]+\/resolve\/[a-f0-9]{40}\/[\w./-]+$/.test(source)
    if (!kernel && !approved.has(source)) throw Error('A request outside the selected model was blocked.')
    const external = init.signal ?? req?.signal
    const signal = external ? AbortSignal.any([lifetime, external]) : lifetime
    const isWeight = weights.includes(source) && method === 'GET'
    let part, missing
    if (isWeight) {
      const header = headers.get('range')
      const match = header?.match(/^bytes=(\d+)-(\d+)$/)
      if (!header || !match) throw Error('The model requires byte range support.')
      // GGUF headers can take several reads. Keep the opening probe so
      // cache verification can distinguish continuations from tensor reads.
      const start = Number(match[1]),
        end = Number(match[2]) + 1
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end <= start)
        throw Error('Invalid weight range.')
      if (!ahead) {
        if (start || (source.endsWith('.gguf') && end > 1)) reads?.get(source)?.push([start, end])
        const pending = start && decoder?.take(source, header, signal)
        if (pending) {
          const response = await pending
          if (response) return response
        }
      }
      part = {
        start,
        end,
        resume(offset: number, signal: AbortSignal) {
          const remaining = new Headers(headers)
          remaining.set('Range', 'bytes=' + offset + '-' + (end - 1))
          return get(source, remaining, signal)
        },
      }
      missing = await localRange(source, start, end, signal)
      signal.throwIfAborted()
      if (missing instanceof Response) return missing
    }
    async function get(target: string, headers: Headers, signal: AbortSignal) {
      const response = await access.request(network, target, {
        method,
        headers,
        signal,
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
      })
      if (response.redirected) {
        const final = new URL(response.url)
        if (
          final.protocol !== 'https:' ||
          final.username ||
          final.password ||
          !(final.hostname === 'huggingface.co' || final.hostname.endsWith('.hf.co'))
        ) {
          await response.body?.cancel()
          throw Error('Unexpected model host.')
        }
        signed.set(final.href, source)
      }
      if (isWeight && response.status === 200) {
        await response.body?.cancel()
        throw new DownloadError('range')
      }
      return response
    }
    const response = await fetchDownload(signal, () => get(url.href, headers, signal), part)
    if (missing && response.status === 206) await retainDirectRange(source, missing, response, signal)
    return response
  }
  const fetchModel: typeof fetch = (input, init) => request(input, init)
  return Object.assign(fetchModel, {
    preloadDecoder: () => decoder?.preload((input, init) => request(input, init, true)),
  })
}
