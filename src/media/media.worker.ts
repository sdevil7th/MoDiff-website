import { HubAccessError } from '../hub-access.ts'
import {
  AceStepPipeline,
  FirstBlockCacheConfig,
  Generator,
  GGUFQuantizationConfig,
  Qwen3VLForConditionalGeneration,
  QwenImage21Pipeline,
  QwenImage21Transformer2DModel,
  UMT5EncoderModel,
  WanPipeline,
  export_to_video,
  type LoadProgressEvent,
  type PipelineProgressCallback,
} from '@huggingface/diffusers'
import { requireCompute, renderFailure } from '../generation/device.ts'
import { videoPreset } from '../browserRunContract.ts'
import { INVITE } from '../edition.ts'
import { mediaFetch } from './request.ts'
import { downloadMessage } from '../generation/download.ts'
import { beginMediaCache, recordMediaCache } from './cache.ts'
import {
  mediaModel,
  QWEN_DENOISER,
  QWEN_ROOT,
  QWEN_TEXT,
  WAN_TEXT,
  validateMedia,
  type MediaInput,
  type MediaKey,
  type MediaReply,
} from './protocol.ts'

const controller = new AbortController()
const { signal } = controller
const send = (data: MediaReply) => self.postMessage(data)
const progress = (label: string, fraction?: number) => send({ progress: { label, fraction } })
let stage = 'the GPU check'
let last = -Infinity
class MediaError extends Error {}

function loading({ phase, component, loaded, total, fromCache }: LoadProgressEvent) {
  if (phase !== 'download' || !component || !loaded || performance.now() - last < 200) return
  last = performance.now()
  stage = 'model loading'
  const part = component.replaceAll('_', ' ')
  progress((fromCache ? 'Reading cached ' : 'Loading ') + part, total ? Math.min(1, loaded / total) : undefined)
}
const rendering: PipelineProgressCallback = (phase, step, total) => {
  if (phase === 'denoise' && step !== undefined && total) {
    stage = 'denoising'
    progress('Step ' + step + ' of ' + total, step / total)
  } else if (phase === 'vae') {
    stage = 'decoding'
    progress('Decoding output')
  } else if (phase === 'vae_encoder' || phase === 'vision_encoder') {
    stage = 'image encoding'
    progress('Encoding inputs')
  } else if (phase === 'text_encoder') {
    stage = 'prompt encoding'
    progress('Encoding prompt')
  }
}

async function png(file: Blob) {
  const error = new MediaError(
    'Use a PNG between 32 and 4096 pixels per side, up to 16 megapixels and an 8:1 aspect ratio.',
  )
  const header = new DataView(await file.slice(0, 24).arrayBuffer())
  if (
    header.byteLength !== 24 ||
    header.getUint32(0) !== 0x89504e47 ||
    header.getUint32(4) !== 0x0d0a1a0a ||
    header.getUint32(8) !== 13 ||
    header.getUint32(12) !== 0x49484452
  )
    throw error
  const width = header.getUint32(16),
    height = header.getUint32(20)
  const small = Math.min(width, height),
    large = Math.max(width, height)
  if (small < 32 || large > 4096 || width * height > 16_000_000 || large > small * 8) throw error
  const image = await createImageBitmap(file).catch(() => {
    throw error
  })
  try {
    if (image.width !== width || image.height !== height) throw error
    const ctx = new OffscreenCanvas(width, height).getContext('2d')
    if (!ctx) throw error
    ctx.drawImage(image, 0, 0)
    return ctx.getImageData(0, 0, width, height)
  } finally {
    image.close()
  }
}

async function checkEncoder() {
  // Mirror export_to_video's exact H.264 profiles before downloading weights.
  if (typeof VideoEncoder !== 'undefined' && typeof VideoFrame !== 'undefined') {
    for (const codec of ['avc1.640028', 'avc1.4d0028', 'avc1.42e028', 'avc1.640033']) {
      const result = await VideoEncoder.isConfigSupported({
        codec,
        width: videoPreset.width,
        height: videoPreset.height,
        framerate: videoPreset.fps,
        bitrate: videoPreset.width * videoPreset.height * 4,
        avc: { format: 'avc' },
      }).catch(() => null)
      if (result?.supported) return
    }
  }
  throw new MediaError('This browser cannot encode the H.264 video preset. Try Chrome or Edge.')
}

const source = { signal, progress_callback: loading }
async function run(input: MediaInput) {
  // A direct worker message must pass the same edition and input checks as Studio.
  let key: MediaKey
  try {
    key = validateMedia(input)
  } catch {
    throw new MediaError('Unsupported media task.')
  }
  const model = mediaModel(key)
  progress('Checking local WebGPU compute')
  await requireCompute()
  if (key === 'wan') await checkEncoder()
  const image: ImageData[] = []
  if (!INVITE && key === 'qwen') for (const file of input.images!) image.push(await png(file))
  stage = 'model preparation'
  const reads = await beginMediaCache(key).catch(() => new Map())
  const fetchModel = mediaFetch(key, signal, self.fetch.bind(self), reads)
  self.fetch = fetchModel
  const pipeline = {
    wan: WanPipeline,
    ace: AceStepPipeline,
    ...(!INVITE && { qwen: QwenImage21Pipeline }),
  }[key]
  if (!pipeline) throw new MediaError('Unsupported media task.')
  const available = await pipeline.checkAvailability(model.id, { revision: model.revision })
  if (!available.ok) throw new MediaError('The selected checkpoint is unavailable on this GPU.')
  progress('Preparing ' + model.name)
  const options = {
    prompt: input.prompt,
    generator: new Generator().manual_seed(input.seed),
    num_inference_steps: key === 'wan' ? videoPreset.steps : 8,
    signal,
    progress_callback: ((...args) => {
      if (args[0] === 'denoise' && args[1] === 1) fetchModel.preloadDecoder()
      rendering(...args)
    }) satisfies PipelineProgressCallback,
  }
  let result: Blob
  if (key === 'wan') {
    // Override the mutable UMT5 default. The library pins the FP16 denoiser
    // separately from the model configs, scheduler, tokenizer and VAE.
    const text_encoder = await UMT5EncoderModel.from_pretrained(model.id, {
      revision: model.revision,
      gguf_file: WAN_TEXT,
    })
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' })
    const pipe = await WanPipeline.from_pretrained(model.id, {
      ...source,
      revision: model.revision,
      text_encoder,
      dtype: adapter?.features.has('shader-f16') ? 'float16' : 'float32',
    })
    // The pipeline keeps separate residuals for the two guidance passes.
    // Approximation applies only to this worker and this explicitly approved run.
    if (input.fastPreview) pipe.transformer.enable_cache(new FirstBlockCacheConfig({ threshold: 0.1 }))
    pipe.enable_model_cpu_offload()
    const { frames } = await pipe({
      ...options,
      negative_prompt: input.negativePrompt ?? '',
      width: videoPreset.width,
      height: videoPreset.height,
      num_frames: videoPreset.frames,
      guidance_scale: 5,
    })
    const video = frames[0]
    if (
      video?.length !== videoPreset.frames ||
      video.some((f) => f.width !== videoPreset.width || f.height !== videoPreset.height)
    )
      throw new MediaError('Wan returned an incomplete video.')
    await pipe.dispose()
    stage = 'MP4 encoding'
    progress('Encoding MP4')
    result = await export_to_video(video, undefined, videoPreset.fps)
  } else if (key === 'ace') {
    const pipe = await AceStepPipeline.from_pretrained(model.id, { ...source, revision: model.revision })
    pipe.enable_model_cpu_offload()
    const { audios } = await pipe({ ...options, lyrics: input.lyrics ?? '', audio_duration: 5 })
    const track = audios[0]
    if (
      !track ||
      track.channels !== 2 ||
      track.sampling_rate !== 48000 ||
      Math.abs(track.audio.length / 96000 - 5) > 0.1 ||
      !track.audio.every(Number.isFinite) ||
      !track.audio.some((x) => Math.abs(x) > 0.00001)
    )
      throw new MediaError('The generated track did not contain five seconds of playable stereo music.')
    result = track.toBlob()
    await pipe.dispose()
  } else if (!INVITE && key === 'qwen') {
    // Pass the base snapshot directly. The GGUF factory's defaults would
    // otherwise resolve both its base and its language encoder on main.
    const transformer = await QwenImage21Transformer2DModel.from_single_file(QWEN_DENOISER, {
      config: QWEN_ROOT,
      quantization_config: new GGUFQuantizationConfig(),
    })
    const text_encoder = await Qwen3VLForConditionalGeneration.from_pretrained(QWEN_ROOT, { gguf_file: QWEN_TEXT })
    const pipe = await QwenImage21Pipeline.from_pretrained(QWEN_ROOT, { ...source, transformer, text_encoder })
    pipe.enable_model_cpu_offload()
    const { images } = await pipe({ ...options, image, width: 512, height: 512, output_resolution: 512 })
    const out = images[0]
    if (out?.width !== 512 || out.height !== 512)
      throw new MediaError('The edit returned an unexpected image size.')
    result = await out.toBlob()
    await pipe.dispose()
  } else throw new MediaError('Unsupported media task.')
  // Storage denial must not discard the finished result.
  await recordMediaCache(key, reads).catch(() => {})
  return result
}

self.onmessage = ({ data }: MessageEvent<MediaInput>) => {
  self.onmessage = null
  run(data)
    .then(
      (result) => send({ result }),
      (error) => {
        const failure = renderFailure(error, stage)
        const message = failure.gpu
          ? failure.message
          : (downloadMessage(error) ??
            (error instanceof MediaError || error instanceof HubAccessError
              ? error.message
              : 'The browser could not finish ' +
                stage +
                '. Check available GPU memory and browser storage, then try again.'))
        send({ error: message, gpu: failure.gpu })
      },
    )
    .finally(() => controller.abort())
}
