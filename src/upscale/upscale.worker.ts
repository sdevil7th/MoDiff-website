import {
  KandinskyImageSRModularPipeline as Upscaler,
  KandinskyImageSRTransformer3DModel as Transformer,
  GGUFQuantizationConfig,
  type LoadProgressEvent,
} from '@huggingface/diffusers'
import {
  UPSCALE_MODEL as model,
  baseRoot,
  weights,
  bounds,
  type Reply,
  type UpscaleInput,
  type UpscaleProgress,
} from './protocol.ts'
import { guardedFetch } from './request.ts'
import { requireCompute, renderFailure } from '../generation/device.ts'

const lifetime = new AbortController()
const signal = lifetime.signal
self.fetch = guardedFetch(signal, self.fetch.bind(self))
const send = (data: Reply) => self.postMessage(data)
const progress = (p: UpscaleProgress) => send({ progress: p })
const sizes = new Map<string, number>()
let last = -Infinity
let stage = 'upscaler preparation'
function load({ phase, component, loaded, fromCache }: LoadProgressEvent) {
  if (phase !== 'download' || !component || !loaded) return
  sizes.set(component, loaded)
  if (performance.now() - last < 250) return
  last = performance.now()
  progress({
    label: fromCache ? 'Reading cached weights' : 'Loading ' + component,
    fraction: Math.min(1, [...sizes.values()].reduce((a, b) => a + b) / model.sizeBytes),
  })
}
async function run({ image, factor, creativity = 4 }: UpscaleInput) {
  const bitmap = await createImageBitmap(image)
  let input: ImageData
  let size: { width: number; height: number }
  try {
    size = bounds(bitmap.width, bitmap.height, factor)
    const ctx = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d')!
    ctx.drawImage(bitmap, 0, 0)
    input = ctx.getImageData(0, 0, bitmap.width, bitmap.height)
  } finally {
    bitmap.close()
  }
  const { width, height } = size
  progress({ label: 'Checking WebGPU' })
  await requireCompute()
  const status = await Upscaler.checkAvailability(model.id, { revision: model.revision, gguf_file: model.file })
  if (!status.ok) throw Error(status.reason ?? 'This device does not support the upscaler.')
  progress({ label: 'Preparing upscaler' })
  // Explicit sources keep the base model pinned independently of its GGUF variant.
  const pipe = await Upscaler.from_pretrained(model.base, {
    revision: model.baseRevision,
    signal,
    progress_callback: load,
  })
  // A failed worker is terminated by its owner. Waiting for a lost device
  // to dispose before notifying the owner can delay recovery indefinitely.
  const transformer = await Transformer.from_single_file(weights, {
    config: baseRoot,
    quantization_config: new GGUFQuantizationConfig(),
    dtype: 'bfloat16',
  })
  pipe.update_components({ transformer })
  await pipe.load_components({ dtype: 'bfloat16' })
  pipe.enable_model_cpu_offload()
  const [out] = await pipe({
    image: input,
    upscale_factor: factor,
    creativity,
    signal,
    progress_callback: (phase, step, total) => {
      stage = phase === 'vae_encoder' ? 'image encoding' : phase === 'vae' ? 'image decoding' : 'upscaling'
      if (phase === 'denoise' && step && total)
        progress({ label: 'Refining tile ' + step + ' of ' + total, fraction: step / total })
      if (phase === 'vae_encoder') progress({ label: 'Encoding picture' })
      if (phase === 'transformer') progress({ label: 'Enhancing detail' })
      if (phase === 'vae') progress({ label: 'Decoding picture' })
    },
  })
  if (!out || out.width !== width || out.height !== height) throw Error('Unexpected output size.')
  const blob = await out.toBlob()
  await pipe.dispose()
  return { image: blob, width, height }
}
self.onmessage = ({ data }: MessageEvent<UpscaleInput>) => {
  run(data)
    .then(
      (result) => send({ result }),
      (e) => {
        const { message, gpu } = renderFailure(e, stage)
        send({ error: message, gpu })
      },
    )
    .finally(() => lifetime.abort())
}
