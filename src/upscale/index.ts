import { closeHubDialogs, hubDialog } from '../hub-dialog.ts'
import { GpuFailure, workerFault } from '../generation/device.ts'
import {
  type UpscaleInput,
  type UpscaleProgress,
  type UpscaleResult,
  type Reply,
  configFiles,
  weights,
  vae,
} from './protocol.ts'
export { UPSCALE_MODEL, type UpscaleFactor, type UpscaleResult, type UpscaleProgress } from './protocol.ts'
export type UpscaleOptions = UpscaleInput & { signal?: AbortSignal; onProgress?: (p: UpscaleProgress) => void }
let stop: (() => void) | undefined
let clearing = false
export async function runUpscale({
  image,
  factor,
  creativity = 4,
  signal,
  onProgress,
}: UpscaleOptions): Promise<UpscaleResult> {
  signal?.throwIfAborted()
  if (stop || clearing) throw Error('Wait for the active upscaler to finish.')
  if (![1, 2, 4].includes(factor) || !Number.isInteger(creativity) || creativity < 0 || creativity > 8)
    throw Error('Choose 1×, 2× or 4× and creativity from 0 to 8.')
  if (
    !(image instanceof Blob) ||
    !image.size ||
    image.size > 16 * 1024 * 1024 ||
    !/^image\/(png|jpeg|webp)$/.test(image.type)
  )
    throw Error('Choose a PNG, JPEG or WebP up to 16 MB.')
  const worker = new Worker(new URL('./upscale.worker.ts', import.meta.url), { type: 'module' })
  let ended = false
  return new Promise<UpscaleResult>((resolve, reject) => {
    stop = () => reject(new DOMException('Upscaling cancelled.', 'AbortError'))
    signal?.addEventListener('abort', stop, { once: true })
    worker.onmessage = (event: MessageEvent<Reply>) => {
      if (ended || hubDialog(worker, event)) return
      const { data } = event
      if ('progress' in data) onProgress?.(data.progress)
      else if ('error' in data) reject(data.gpu ? new GpuFailure(data.error) : Error(data.error))
      else resolve(data.result)
    }
    const fallback = 'The upscaler stopped. Try a smaller image in Chrome or Edge.'
    worker.onerror = (e) => reject(workerFault(e.message || fallback, 'upscaling'))
    worker.onmessageerror = () => reject(Error(fallback))
    worker.postMessage({ image, factor, creativity } satisfies UpscaleInput)
  }).finally(() => {
    ended = true
    if (stop) signal?.removeEventListener('abort', stop)
    closeHubDialogs(worker)
    worker.terminate()
    stop = undefined
  })
}
export async function disposeUpscale() {
  stop?.()
}

// Delete only this route's two exact resources, including the cached GGUF byte ranges.
async function removeModel(name: string, url: string) {
  if (!globalThis.indexedDB) return
  if (!(await indexedDB.databases()).some((db) => db.name === name)) return
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.open(name)
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const db = request.result
      try {
        const tx = db.transaction(['chunks', 'meta'], 'readwrite')
        tx.oncomplete = () => resolve()
        tx.onabort = () => reject(tx.error)
        tx.objectStore('chunks').delete(IDBKeyRange.bound([url], [url, [], []]))
        tx.objectStore('meta').delete(url)
      } catch (e) {
        reject(e)
      } finally {
        db.close()
      }
    }
  })
}
export async function clearUpscaleCache() {
  if (stop || clearing) throw Error('Wait for the upscaler to finish.')
  clearing = true
  try {
    await removeModel('gguf-cache-v1', weights)
    await removeModel('safetensors-cache-v1', vae)
    if (globalThis.caches && (await caches.has('resource-cache-v1'))) {
      const configCache = await caches.open('resource-cache-v1')
      await Promise.all(configFiles.map((url) => configCache.delete(url)))
    }
  } finally {
    clearing = false
  }
}
