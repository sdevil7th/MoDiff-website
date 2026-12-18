import { closeHubDialogs, hubDialog } from '../hub-dialog.ts'
import type { Command, GenerationProgress, Reply } from './protocol.ts'
import { GpuFailure, type DeviceCheck, workerFault } from './device.ts'
import { isOutputSize } from './protocol.ts'
export { checkDevice } from './device.ts'
export { MODEL, type GenerationProgress } from './protocol.ts'

export type GenerateOptions = {
  prompt: string
  seed: number
  size?: number
  signal?: AbortSignal
  onProgress?: (progress: GenerationProgress) => void
}

/** Dedicated, bounded worker for an explicit no-download recheck from Models. */
export async function probeGpu(signal: AbortSignal): Promise<DeviceCheck> {
  signal.throwIfAborted()
  const worker = new Worker(new URL('./probe.worker.ts', import.meta.url), { type: 'module' })
  let timer: ReturnType<typeof setTimeout> | undefined
  let stop: (() => void) | undefined
  try {
    return await new Promise<DeviceCheck>((resolve, reject) => {
      stop = () => reject(signal.reason)
      signal.addEventListener('abort', stop, { once: true })
      timer = setTimeout(
        () =>
          resolve({
            ok: false,
            reason: 'The GPU check took too long. Close other GPU applications and check again.',
          }),
        15000,
      )
      worker.onerror = worker.onmessageerror = () =>
        resolve({ ok: false, reason: 'The GPU check worker could not start. Try reloading the page.' })
      worker.onmessage = ({ data }: MessageEvent<DeviceCheck>) => resolve(data)
      worker.postMessage('check')
    })
  } finally {
    if (stop) signal.removeEventListener('abort', stop)
    clearTimeout(timer)
    worker.terminate()
  }
}

type Session = {
  worker: Worker
  stop?: Promise<void>
  stopped?: () => void
  call?: {
    progress?: GenerateOptions['onProgress']
    finish: (image: Blob) => void
    fail: (error: Error) => void
  }
}
let session: Session | undefined
let clearing = false

function close(s: Session) {
  if (session === s) session = undefined
  closeHubDialogs(s.worker)
  s.worker.terminate()
  s.stopped?.()
}

function open(): Session {
  const worker = new Worker(new URL('./runtime.worker.ts', import.meta.url), { type: 'module' })
  const s: Session = { worker }
  const fail = (error: Error) => {
    s.call?.fail(error)
    close(s)
  }
  worker.onmessage = (event: MessageEvent<Reply>) => {
    if (hubDialog(worker, event)) return
    const { data } = event
    switch (data.type) {
      case 'progress':
        s.call?.progress?.(data.progress)
        break
      case 'result':
        s.call?.finish(data.image)
        break
      case 'error':
        fail(data.gpu ? new GpuFailure(data.message) : new Error(data.message))
        break
      case 'stopped':
        close(s)
        break
    }
  }
  worker.onerror = (e) =>
    fail(
      workerFault(
        e.message || 'Could not start the generation worker. Reload the page and try again.',
        'generation',
      ),
    )
  worker.onmessageerror = () => fail(new Error('The generation worker could not deliver the result.'))
  return s
}

export async function generate({ prompt, seed, size, signal, onProgress }: GenerateOptions): Promise<Blob> {
  if (size !== undefined && !isOutputSize(size))
    throw new Error('Choose an output size of 512, 768 or 1024 pixels.')
  if (!prompt.trim() || prompt.length > 4096) throw new Error('Enter a prompt between 1 and 4096 characters.')
  if (!Number.isSafeInteger(seed) || seed < 0 || seed > 0xffffffff)
    throw new Error('Seed must be a whole number from 0 to 4294967295.')
  signal?.throwIfAborted()
  if (session?.call || clearing) throw new Error('Please wait for the previous operation to finish.')
  if (session?.stop) await session.stop
  signal?.throwIfAborted()
  if (session?.call || clearing) throw new Error('Please wait for the previous operation to finish.')
  const s = (session ??= open())
  const abort = () => {
    void dispose()
  }
  try {
    return await new Promise<Blob>((resolve, reject) => {
      s.call = { progress: onProgress, finish: resolve, fail: reject }
      signal?.addEventListener('abort', abort, { once: true })
      s.worker.postMessage({
        type: 'run',
        prompt,
        seed,
        ...(size === undefined ? {} : { size }),
      } satisfies Command)
    })
  } finally {
    signal?.removeEventListener('abort', abort)
    s.call = undefined
  }
}

/** Cooperative shutdown first. A hung GPU or stalled import must not block later attempts. */
export async function dispose(): Promise<void> {
  const s = session
  if (!s) return
  if (s.stop) return s.stop
  s.stop = new Promise<void>((resolve) => {
    const timer = setTimeout(() => close(s), 3000)
    s.stopped = () => {
      clearTimeout(timer)
      resolve()
    }
    s.call?.fail(new DOMException('Generation cancelled.', 'AbortError'))
    s.worker.postMessage({ type: 'stop' } satisfies Command)
  })
  return s.stop
}

/** Cache namespace from @huggingface/diffusers@0.0.1-preview.1. Recheck on upgrade. */
const CACHE = 'bonsai-image-v1'
export async function clearModelCache(): Promise<void> {
  if (clearing) throw new Error('Model cache removal is already in progress.')
  clearing = true
  try {
    await dispose()
    if (globalThis.indexedDB)
      await new Promise<void>((resolve, reject) => {
        const request = indexedDB.deleteDatabase(CACHE)
        request.onsuccess = () => resolve()
        request.onerror = () => reject(request.error)
        request.onblocked = () => reject(new Error('Close other Playground tabs and try again.'))
      })
    if (globalThis.caches) await caches.delete(CACHE)
  } finally {
    clearing = false
  }
}
