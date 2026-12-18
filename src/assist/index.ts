import { closeHubDialogs, hubDialog } from '../hub-dialog.ts'
import { ASSIST_MODELS, cacheName } from './protocol.ts'
import type { AssistEvent, AssistInput, AssistProgress, AssistResult, AssistTask } from './protocol.ts'
export { ASSIST_MODELS, type AssistProgress, type AssistTask, type AssistResult }
export type AssistOptions = {
  task: AssistTask
  image?: Blob
  text?: string
  maxNewTokens?: number
  audio?: Blob
  signal?: AbortSignal
  onProgress?: (p: AssistProgress) => void
}

let cancel: (() => void) | undefined
let clearing = false

async function decodeAudio(file: Blob): Promise<Float32Array> {
  if (!file.size || file.size > 10 * 1024 * 1024) throw Error('Choose an audio clip up to 10 MB.')
  // Decoding is available on the main thread only. No audio device is requested.
  const context = new OfflineAudioContext(1, 1, 16000)
  let data: AudioBuffer
  try {
    data = await context.decodeAudioData(await file.arrayBuffer())
  } catch {
    throw Error('This browser could not decode the file. Try WAV or MP3.')
  }
  if (!data.length || data.duration > 30) throw Error('Choose a recording up to 30 seconds.')
  const mono = new Float32Array(data.length)
  for (let ch = 0; ch < data.numberOfChannels; ch++) {
    const samples = data.getChannelData(ch)
    for (let i = 0; i < mono.length; i++) mono[i] += samples[i] / data.numberOfChannels
  }
  if (!mono.some((x) => Math.abs(x) > 0.00001)) throw Error('This clip is silent. Try a recording with speech.')
  return mono
}

/** One explicit job owns one worker. Release its WASM memory before returning the result. */
export async function runAssist(options: AssistOptions): Promise<AssistResult> {
  const { task, signal, onProgress, image, text, audio } = options
  signal?.throwIfAborted()
  if (!Object.hasOwn(ASSIST_MODELS, task)) throw Error('Choose a supported tool.')
  if (cancel || clearing) throw Error('Wait for the active tool to finish.')
  if (text !== undefined && (typeof text !== 'string' || text.length > 1200))
    throw Error('Use at most 1,200 characters.')
  if (task === 'suggest' && !text?.trim()) throw Error('Write a prompt first.')
  if (task === 'transcribe' && !(audio instanceof Blob)) throw Error('Choose an audio clip.')
  const needsImage = task !== 'suggest' && task !== 'transcribe'
  if (
    needsImage &&
    (!(image instanceof Blob) ||
      !image.size ||
      image.size > 16 * 1024 * 1024 ||
      !/^image\/(png|jpeg|webp)$/.test(image.type))
  )
    throw Error('Choose a PNG, JPEG or WebP image up to 16 MB.')
  let worker: Worker | undefined
  let ended = false
  const request: AssistInput = { task }
  if (options.maxNewTokens !== undefined) {
    const limit = options.maxNewTokens
    if (task !== 'caption' || !Number.isInteger(limit) || limit < 1 || limit > 256)
      throw Error('Caption length must be between 1 and 256 new tokens.')
    request.maxNewTokens = limit
  }
  if (needsImage) request.image = image
  if (task === 'suggest' || task === 'caption') request.text = text
  return new Promise<AssistResult>((resolve, reject) => {
    const stop = () => reject(new DOMException('Tool stopped.', 'AbortError'))
    cancel = stop
    signal?.addEventListener('abort', stop, { once: true })
    async function start() {
      if (task === 'transcribe') {
        onProgress?.({ label: 'Decoding audio' })
        request.samples = await decodeAudio(audio!)
      }
      if (ended || signal?.aborted) return
      worker = new Worker(new URL('./assist.worker.ts', import.meta.url), { type: 'module' })
      worker.onmessage = (event: MessageEvent<AssistEvent>) => {
        if (ended || hubDialog(worker!, event)) return
        const { data } = event
        if ('progress' in data) onProgress?.(data.progress)
        else if ('error' in data) reject(Error(data.error))
        else resolve(data.result)
      }
      worker.onerror = worker.onmessageerror = () =>
        reject(Error('Could not start the local tool. Reload and try again.'))
      worker.postMessage(request)
    }
    void start().catch(reject)
  }).finally(() => {
    ended = true
    if (cancel) signal?.removeEventListener('abort', cancel)
    cancel = undefined
    if (worker) closeHubDialogs(worker)
    worker?.terminate()
  })
}

export async function disposeAssist() {
  cancel?.()
}

export async function clearAssistCache(task: AssistTask) {
  const key = cacheName(task)
  if (cancel || clearing) throw Error('Wait for the active tool to finish.')
  clearing = true
  try {
    if (globalThis.caches) await caches.delete(key)
  } finally {
    clearing = false
  }
}
