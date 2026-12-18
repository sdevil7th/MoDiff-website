import { hubAccess } from '../hub-access.ts'
import { configFiles, weights, vae } from './protocol.ts'

const permitted = new Set([weights, vae, ...configFiles])
/** The Modular API does not expose fetch. Scope this guard to its one-shot worker. */
export function guardedFetch(signal: AbortSignal, network: typeof fetch): typeof fetch {
  const access = hubAccess()
  const redirects = new Set<string>()
  return async (input, init = {}) => {
    const url = new URL(input instanceof Request ? input.url : input)
    const method = init.method ?? (input instanceof Request ? input.method : 'GET')
    const kernel =
      /^https:\/\/huggingface\.co\/kernels\/webgpu-kernels\/[\w.-]+\/resolve\/[a-f0-9]{40}\/[\w./-]+$/.test(
        url.href,
      )
    if (!(kernel || permitted.has(url.href) || redirects.has(url.href)) || !['GET', 'HEAD'].includes(method))
      throw Error('An unreviewed model request was blocked.')
    const request = {
      ...init,
      method,
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      signal: init.signal ? AbortSignal.any([signal, init.signal]) : signal,
    } as RequestInit
    for (let attempt = 0; ; attempt++) {
      request.signal?.throwIfAborted()
      try {
        const res = await access.request(network, input, request)
        if (res.redirected) {
          const final = new URL(res.url)
          if (
            final.protocol !== 'https:' ||
            !(final.hostname === 'huggingface.co' || final.hostname.endsWith('.hf.co'))
          )
            throw Error('Unexpected host.')
          redirects.add(final.href)
        }
        if (attempt === 2 || ![502, 503, 504].includes(res.status)) return res
        await res.body?.cancel()
      } catch (error) {
        if (!(error instanceof TypeError) || attempt === 2) throw error
      }
      signal.throwIfAborted()
      await new Promise((resolve) => setTimeout(resolve, 500 * (attempt + 1)))
    }
  }
}
