// Only a dedicated model worker can ask its own creator for access. The port is
// single-use and never shared with the editor, document or progress messages.
export class HubAccessError extends Error {}

export function validHubToken(value: unknown): value is string {
  return typeof value === 'string' && /^hf_[A-Za-z0-9]{20,128}$/.test(value)
}

function ask(repo: string) {
  return new Promise<string | null>((resolve) => {
    const { port1, port2 } = new MessageChannel()
    function finish(value: unknown) {
      clearTimeout(timer)
      port1.close()
      resolve(validHubToken(value) ? value : null)
    }
    const timer = setTimeout(() => finish(null), 300_000)
    port1.onmessage = ({ data }) => finish(data)
    port1.onmessageerror = () => finish(null)
    self.postMessage({ type: 'hub-access', repo }, { transfer: [port2] })
  })
}

// Call only AFTER an adapter has matched its immutable model file allowlist.
// Every file gets an anonymous request, even when another file required access.
const pinned = /^https:\/\/huggingface\.co\/([\w-]+\/[\w.-]+)\/resolve\/([0-9a-f]{40})\/[\w./-]+$/
export function hubAccess() {
  const grants = new Map<string, Promise<string | null>>()
  async function request(network: typeof fetch, input: RequestInfo | URL, init: RequestInit) {
    const source = input instanceof Request ? input : undefined
    const headers = new Headers(init.headers ?? source?.headers)
    if (headers.has('Authorization')) throw Error('Unsupported model request.')
    const response = await network(input, init)
    if (
      (response.status !== 401 && response.status !== 403) ||
      response.redirected ||
      response.headers.get('X-Error-Code') !== 'GatedRepo'
    )
      return response

    const url = source?.url ?? String(input)
    const match = pinned.exec(url)
    const method = init.method ?? source?.method ?? 'GET'
    if (!match || response.url !== url || !['GET', 'HEAD'].includes(method)) return response
    await response.body?.cancel()
    init.signal?.throwIfAborted()
    const [, repo, revision] = match
    const key = repo + '@' + revision
    if (!grants.has(key)) grants.set(key, ask(repo))
    const token = await grants.get(key)
    init.signal?.throwIfAborted()
    if (!token)
      throw new HubAccessError('Gated model download cancelled. Choose another model or retry with access.')

    // Use a fresh request to the exact resolver URL. Browser Fetch strips
    // Authorization on cross-origin redirects. Signed CDN reads stay anonymous.
    const retry = new Headers({ Authorization: 'Bearer ' + token })
    const range = headers.get('Range')
    if (range) retry.set('Range', range)
    let result
    try {
      result = await network(url, {
        method,
        headers: retry,
        credentials: 'omit',
        mode: 'cors',
        cache: 'no-store',
        referrerPolicy: 'no-referrer',
        signal: init.signal,
      })
    } catch {
      init.signal?.throwIfAborted()
      throw new HubAccessError('Hugging Face could not be reached. Check your connection and try again.')
    }
    if (result.status === 401 || result.status === 403) {
      await result.body?.cancel()
      throw new HubAccessError(
        'Hugging Face denied access. Check model approval and token permissions before retrying.',
      )
    }
    return result
  }
  return { request, clear: () => grants.clear() }
}
