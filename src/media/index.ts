import { closeHubDialogs, hubDialog } from '../hub-dialog.ts'
import { GpuFailure, workerFault } from '../generation/device.ts'
import { mediaFormat } from '../browserRunContract.ts'
import {
  type MediaInput,
  type MediaProgress,
  type MediaKey,
  type MediaReply,
  validateMedia,
} from './protocol.ts'
import { removeMedia } from './cache.ts'
export {
  MEDIA_MODELS,
  MEDIA_TASKS,
  mediaResources,
  validateMedia,
  type MediaKey,
  type MediaInput,
  type MediaProgress,
} from './protocol.ts'
export { readMediaCache } from './cache.ts'

export type MediaOptions = MediaInput & {
  signal?: AbortSignal
  onProgress?: (progress: MediaProgress) => void
}

let cancel: (() => void) | undefined
let clearing = false

/** One tightly scoped worker owns the GPU and all model requests for this run. */
export async function runMedia({ signal, onProgress, ...input }: MediaOptions): Promise<Blob> {
  signal?.throwIfAborted()
  if (cancel || clearing) throw Error('Wait for the active media task to finish.')
  validateMedia(input)
  const worker = new Worker(new URL('./media.worker.ts', import.meta.url), { type: 'module' })
  let ended = false
  return new Promise<Blob>((resolve, reject) => {
    cancel = () => reject(new DOMException('Media generation cancelled.', 'AbortError'))
    signal?.addEventListener('abort', cancel, { once: true })
    worker.onmessage = (event: MessageEvent<MediaReply>) => {
      if (ended || hubDialog(worker, event)) return
      const { data } = event
      if ('progress' in data) onProgress?.(data.progress)
      else if ('error' in data) reject(data.gpu ? new GpuFailure(data.error) : Error(data.error))
      else {
        const mime = mediaFormat(input.task).type
        if (!(data.result instanceof Blob) || data.result.type !== mime || data.result.size === 0)
          reject(Error('The browser returned an invalid file.'))
        else resolve(data.result)
      }
    }
    const failure = 'The media worker stopped. Close other GPU applications and retry.'
    worker.onerror = (event) => {
      const error = workerFault(event.message || failure, 'media generation')
      reject(error instanceof GpuFailure ? error : Error(failure))
    }
    worker.onmessageerror = () => reject(Error(failure))
    worker.postMessage(input)
  }).finally(() => {
    ended = true
    if (cancel) signal?.removeEventListener('abort', cancel)
    closeHubDialogs(worker)
    worker.terminate()
    cancel = undefined
  })
}

export async function disposeMedia() {
  cancel?.()
}

export async function clearMediaCache(key: MediaKey) {
  if (cancel || clearing) throw Error('Wait for the active media task to finish.')
  clearing = true
  try {
    await removeMedia(key)
  } finally {
    clearing = false
  }
}
