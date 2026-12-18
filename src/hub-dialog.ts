// Only dedicated model-worker events can enter the queue, never window
// messages from the editor or a parent page. No credentials in UI state.
type Challenge = { worker: Worker; repo: string; port: MessagePort; timer: number }
const pending: Challenge[] = []
const listeners = new Set<() => void>()
export const currentChallenge = () => pending[0]
export function onChallenge(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function hubDialog(worker: Worker, event: MessageEvent) {
  if (event.data?.type !== 'hub-access') return false
  const port = event.ports[0]
  if (!port) return true
  const repo = event.data.repo
  if (typeof repo !== 'string' || !/^[\w-]+\/[\w.-]+$/.test(repo) || !isSecureContext) {
    port.postMessage(null)
    port.close()
    return true
  }
  const timer = window.setTimeout(() => answer(challenge, null), 300_000)
  const challenge = { worker, repo, port, timer }
  if (!pending.length) window.addEventListener('pagehide', clearPending)
  pending.push(challenge)
  listeners.forEach((notify) => notify())
  return true
}

export function answer(challenge: Challenge, token: string | null) {
  const i = pending.indexOf(challenge)
  if (i === -1) return
  pending.splice(i, 1)
  if (!pending.length) window.removeEventListener('pagehide', clearPending)
  window.clearTimeout(challenge.timer)
  challenge.port.postMessage(token)
  challenge.port.close()
  listeners.forEach((notify) => notify())
}

function clearPending() {
  for (const item of [...pending]) answer(item, null)
}

export function closeHubDialogs(worker: Worker) {
  for (const item of [...pending]) {
    if (item.worker === worker) answer(item, null)
  }
}
