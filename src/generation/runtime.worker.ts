import { hubAccess } from '../hub-access.ts'
import { Flux2KleinPipeline, Generator, type LoadProgressEvent } from '@huggingface/diffusers'
import { MODEL, type Command, type GenerationProgress, type Reply, type Run } from './protocol.ts'
import { createModelFetch } from './model-fetch.ts'
import { downloadMessage } from './download.ts'
import { requireCompute, renderFailure } from './device.ts'

// This dedicated worker is created only by a user-initiated generation. Terminating
// the worker also closes the library's IndexedDB handles before cache removal.
let pipe: Flux2KleinPipeline | undefined
let running: Promise<void> | undefined
const lifetime = new AbortController()
const { signal } = lifetime
const send = (message: Reply) => self.postMessage(message)
const progress = (value: GenerationProgress) => {
  if (!signal.aborted) send({ type: 'progress', progress: value })
}

const access = hubAccess()
const fetchModel = createModelFetch(signal, access)

// Components stream concurrently. Summing the latest count for each prevents
// counting overlapping progress notifications as additional downloads.
const weights = new Map<string, number>()
let lastReported = -Infinity
let stage = 'the GPU check'
function reportLoad({ component, loaded, phase, fromCache }: LoadProgressEvent) {
  if (!component || loaded === undefined || phase !== 'download') return
  weights.set(component, loaded)
  const now = performance.now()
  if (now - lastReported < 150) return
  lastReported = now
  const loadedBytes = [...weights.values()].reduce((a, b) => a + b, 0)
  progress({
    stage: 'loading',
    label: fromCache ? 'Reading cached model' : 'Loading model weights',
    loadedBytes,
    fraction: Math.min(1, loadedBytes / MODEL.sizeBytes),
  })
}

async function run({ prompt, seed, size = MODEL.width }: Run) {
  if (!pipe) {
    stage = 'the GPU check'
    progress({ stage: 'checking', label: 'Checking local GPU compute' })
    await requireCompute()
    signal.throwIfAborted()
    progress({ stage: 'checking', label: 'Checking WebGPU support for Bonsai' })
    stage = 'model preparation'
    const source = { revision: MODEL.revision, fetch: fetchModel }
    const check = await Flux2KleinPipeline.checkAvailability(MODEL.id, source)
    signal.throwIfAborted()
    if (!check.ok) throw new Error(check.reason ?? 'This GPU cannot run Bonsai Image.')
    progress({ stage: 'loading', label: 'Preparing model files' })
    pipe = await Flux2KleinPipeline.from_pretrained(MODEL.id, {
      ...source,
      signal,
      progress_callback: reportLoad,
    })
    signal.throwIfAborted()
  }
  let hasSteps = false
  stage = 'prompt encoding'
  const { images } = await pipe({
    prompt,
    generator: new Generator().manual_seed(seed),
    width: size,
    height: size,
    num_inference_steps: MODEL.steps,
    signal,
    progress_callback: (phase, step, total) => {
      if (phase === 'denoise' || phase === 'transformer') stage = 'denoising'
      if (phase === 'denoise' && step !== undefined && total) {
        hasSteps = true
        progress({ stage: 'generating', label: 'Step ' + step + ' of ' + total, fraction: step / total })
      } else if (phase === 'vae') {
        stage = 'image decoding'
        progress({ stage: 'decoding', label: 'Decoding image' })
      } else if (!hasSteps) {
        // Each step also emits internal timing details. Preserve the numbered
        // progress indicator through these events until decoding starts.
        progress({
          stage: 'generating',
          label: phase === 'text_encoder' ? 'Encoding prompt' : 'Generating image',
        })
      }
    },
  })
  signal.throwIfAborted()
  const result = images[0]
  if (!result || result.width !== size || result.height !== size) {
    throw new Error('The generated image did not match the expected dimensions.')
  }
  const image = await result.toBlob()
  signal.throwIfAborted()
  progress({ stage: 'ready', label: 'Image ready', fraction: 1 })
  send({ type: 'result', image })
}

async function release() {
  lifetime.abort()
  await running?.catch(() => {})
  await pipe?.dispose().catch(() => {})
  pipe = undefined
}

self.onmessage = ({ data }: MessageEvent<Command>) => {
  if (data.type === 'stop') {
    void release().then(() => send({ type: 'stopped' }))
    return
  }
  if (signal.aborted || running) return
  running = run(data)
  running
    .catch((err: unknown) => {
      if (signal.aborted) return
      // The owner terminates the failed worker. Do not wait for a lost GPU's own cleanup.
      const failure = renderFailure(err, stage)
      send({
        type: 'error',
        gpu: failure.gpu,
        message: failure.gpu ? failure.message : (downloadMessage(err) ?? failure.message),
      })
      lifetime.abort()
    })
    .finally(() => {
      access.clear()
      running = undefined
    })
}
