import { hubAccess } from '../hub-access.ts'
import { DownloadError, fetchDownload } from './download.ts'
import { MODEL } from './protocol.ts'
import { cachedRange } from './range-response.ts'

const modelRoot = 'https://huggingface.co/' + MODEL.id + '/resolve/' + MODEL.revision + '/'
// The library reuses the final signed URL of each successful range request.
// Accept only redirects reached from this session's pinned model files.
export function createModelFetch(signal: AbortSignal, access = hubAccess()) {
  const signed = new Map<string, string>()
  return async function fetchModel(url: string, init: RequestInit = {}) {
    const resolved = new URL(url)
    const original = resolved.href.startsWith(modelRoot) ? resolved.href : signed.get(resolved.href)
    if (!original || !['GET', 'HEAD'].includes(init.method ?? 'GET')) {
      throw new Error('A model request did not match the reviewed checkpoint.')
    }
    const options: RequestInit = {
      ...init,
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      signal: init.signal ? AbortSignal.any([init.signal, signal]) : signal,
    }
    const cached = await cachedRange(original, options)
    options.signal?.throwIfAborted()
    if (cached) return cached
    const get = async (target: URL, init: RequestInit) => {
      const response = await access.request(fetch, target, init)
      if (response.redirected) {
        const final = new URL(response.url)
        if (
          final.protocol !== 'https:' ||
          final.username ||
          final.password ||
          !(final.hostname === 'huggingface.co' || final.hostname.endsWith('.hf.co'))
        ) {
          await response.body?.cancel()
          throw new Error('An unexpected model delivery host was returned.')
        }
        signed.set(final.href, original)
      }
      if (range && response.status === 200 && response.body) {
        await response.body.cancel()
        throw new DownloadError('range')
      }
      return response
    }
    const headers = new Headers(options.headers)
    const match =
      (init.method ?? 'GET') === 'GET' && original.endsWith('.safetensors')
        ? headers.get('range')?.match(/^bytes=(\d+)-(\d+)$/i)
        : undefined
    const start = Number(match?.[1]),
      end = Number(match?.[2]) + 1
    const range =
      Number.isSafeInteger(start) && Number.isSafeInteger(end) && end > start
        ? {
            start,
            end,
            resume(offset: number, signal: AbortSignal) {
              const remaining = new Headers(headers)
              remaining.set('Range', 'bytes=' + offset + '-' + (end - 1))
              return get(new URL(original), { ...options, headers: remaining, signal })
            },
          }
        : undefined
    return fetchDownload(options.signal!, () => get(resolved, options), range)
  }
}
