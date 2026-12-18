import { videoPreset } from '../browserRunContract.ts'
import { INVITE } from '../edition.ts'

// The GGUF companions and Wan denoiser are separate snapshots. Passing a
// single revision to the pipeline would still load several mutable defaults.
const root = (id: string, sha: string) => 'https://huggingface.co/' + id + '/resolve/' + sha
const qwen = INVITE
  ? undefined
  : ({
      id: 'unsloth/Qwen-Image-2.1-Turbo-GGUF',
      name: 'Qwen-Image 2.1 Turbo',
      revision: 'bd53e520a64472adaff780da0b2f2d7eb1605e30',
      license: 'Qwen Research License',
      sizeBytes: 9_200_000_000,
    } as const)
export const MEDIA_MODELS = Object.freeze({
  wan: {
    id: 'Wan-AI/Wan2.1-T2V-1.3B-Diffusers',
    name: 'Wan 2.1 T2V 1.3B',
    revision: '0fad780a534b6463e45facd96134c9f345acfa5b',
    license: 'Apache-2.0',
    sizeBytes: 6_425_000_000,
  },
  ace: {
    id: 'ACE-Music/acestep-v15-xl-turbo-diffusers',
    name: 'ACE-Step 1.5 XL Turbo',
    revision: '200ba991ae448051e14b0183157e35c2d27c9fb0',
    license: 'MIT',
    sizeBytes: 11_100_000_000,
  },
  ...(qwen && { qwen }),
} as const)

export type MediaKey = keyof typeof MEDIA_MODELS
export const MEDIA_TASKS = Object.freeze({
  text_to_video: 'wan',
  text_to_audio: 'ace',
  ...(!INVITE && ({ edit_image: 'qwen', multi_image_reference_edit: 'qwen' } as const)),
} as const)

export type MediaInput = {
  task: keyof typeof MEDIA_TASKS
  prompt: string
  seed: number
  width?: number
  height?: number
  frames?: number
  steps?: number
  guidance?: number
  /** Per-run approximation, never a field from the saved workflow. */
  fastPreview?: boolean
  negativePrompt?: string
  lyrics?: string
  duration?: number
  images?: Blob[]
}
export type MediaProgress = { label: string; fraction?: number }
export type MediaReply = { result: Blob } | { error: string; gpu: boolean } | { progress: MediaProgress }

export function mediaKey(task: MediaInput['task']): MediaKey {
  const key = typeof task === 'string' && Object.hasOwn(MEDIA_TASKS, task) && MEDIA_TASKS[task]
  if (!key) throw Error('Unsupported media task.')
  return key
}

export function mediaModel(key: MediaKey) {
  const model = typeof key === 'string' && Object.hasOwn(MEDIA_MODELS, key) && MEDIA_MODELS[key]
  if (!model) throw Error('Unsupported browser model.')
  return model
}

/** Reject changes to fixed browser settings instead of silently ignoring them. */
export function validateMedia(input: MediaInput) {
  const key = mediaKey(input?.task)
  if (input.fastPreview !== undefined && (key !== 'wan' || typeof input.fastPreview !== 'boolean'))
    throw Error('Fast preview is available only for video.')
  if (typeof input.prompt !== 'string' || !input.prompt.trim() || input.prompt.length > 4096)
    throw Error('Enter a prompt of up to 4,096 characters.')
  if (!Number.isInteger(input.seed) || input.seed < 0 || input.seed > 0xffffffff) throw Error('Check the seed.')
  const steps = key === 'wan' ? videoPreset.steps : 8
  if ((input.steps ?? steps) !== steps) throw Error(`This browser model uses ${steps} steps.`)
  if (
    input.negativePrompt !== undefined &&
    (typeof input.negativePrompt !== 'string' ||
      input.negativePrompt.length > 4096 ||
      (key !== 'wan' && input.negativePrompt))
  )
    throw Error('Only video accepts a negative prompt of up to 4,096 characters.')
  if (
    input.lyrics !== undefined &&
    (typeof input.lyrics !== 'string' || input.lyrics.length > 4096 || (key !== 'ace' && input.lyrics))
  )
    throw Error('Only music accepts lyrics of up to 4,096 characters.')
  if (
    key === 'wan' &&
    ((input.width ?? videoPreset.width) !== videoPreset.width ||
      (input.height ?? videoPreset.height) !== videoPreset.height ||
      (input.frames ?? videoPreset.frames) !== videoPreset.frames ||
      (input.guidance ?? 5) !== 5)
  )
    throw Error('Use the 512 × 288 video preset with 17 frames.')
  if (key === 'ace' && (input.duration ?? 5) !== 5) throw Error('Use the five-second music preset.')
  if (!INVITE && key === 'qwen') {
    const count = input.task === 'edit_image' ? 1 : 2
    if ((input.width ?? 512) !== 512 || (input.height ?? 512) !== 512)
      throw Error('Use the 512 × 512 image preset.')
    if (!Array.isArray(input.images) || input.images.length !== count)
      throw Error(count === 1 ? 'Choose one PNG.' : 'Choose two PNGs in prompt order.')
    for (const file of input.images)
      if (!(file instanceof Blob) || file.type !== 'image/png' || !file.size || file.size > 16 * 1024 * 1024)
        throw Error('Use PNG inputs of up to 16 MiB each.')
  } else if (input.images?.length) throw Error('This task does not take image inputs.')
  return key
}

const wan = MEDIA_MODELS.wan
const ace = MEDIA_MODELS.ace
const denoiser = root(wan.id, 'dd9313515fdad8a9fcef162db68309090805ed30')
export const WAN_TEXT =
  root('city96/umt5-xxl-encoder-gguf', 'b535255bee98c2b0a59ea7c0ae2dcd0c6657b3b7') +
  '/umt5-xxl-encoder-Q3_K_M.gguf'
export const QWEN_ROOT = INVITE
  ? ''
  : root('Qwen/Qwen-Image-2.1-Turbo', 'fc13ba1986fcb905854dc8de2f52eee395f49b5b')
export const QWEN_TEXT = INVITE
  ? ''
  : root('unsloth/Qwen3-VL-8B-Instruct-GGUF', 'b93a7ee713758252c555be4210c00540df954dc2') +
    '/Qwen3-VL-8B-Instruct-Q3_K_M.gguf'
export const QWEN_DENOISER = qwen ? root(qwen.id, qwen.revision) + '/qwen-image-2.1-turbo-Q3_K_M.gguf' : ''

const basic = [
  'model_index.json',
  'scheduler/scheduler_config.json',
  'text_encoder/config.json',
  'vae/config.json',
]
const tokenizer = ['tokenizer/tokenizer.json', 'tokenizer/tokenizer_config.json']
const files = (base: string, paths: string[]) => paths.map((path) => base + '/' + path)

export function mediaResources(key: MediaKey) {
  if (key === 'wan') {
    const base = root(wan.id, wan.revision)
    return {
      configs: [...files(base, [...basic, ...tokenizer]), denoiser + '/transformer/config.json'],
      weights: [
        WAN_TEXT,
        denoiser + '/transformer/diffusion_pytorch_model.fp16.safetensors',
        base + '/vae/diffusion_pytorch_model.safetensors',
      ],
    }
  }
  if (key === 'ace') {
    const base = root(ace.id, ace.revision)
    return {
      configs: files(base, [
        ...basic,
        ...tokenizer,
        'transformer/config.json',
        'condition_encoder/config.json',
        'transformer/diffusion_pytorch_model.safetensors.index.json',
      ]),
      weights: files(base, [
        'text_encoder/model.safetensors',
        'condition_encoder/diffusion_pytorch_model.safetensors',
        'transformer/diffusion_pytorch_model-00001-of-00002.safetensors',
        'transformer/diffusion_pytorch_model-00002-of-00002.safetensors',
        'vae/diffusion_pytorch_model.safetensors',
      ]),
    }
  }
  if (INVITE || key !== 'qwen') throw Error('Unsupported browser model.')
  return {
    configs: files(QWEN_ROOT, [
      ...basic,
      'transformer/config.json',
      'processor/tokenizer.json',
      'processor/tokenizer_config.json',
      'processor/processor_config.json',
    ]),
    // The vision tower is read sparsely from the original text encoder.
    weights: [
      QWEN_DENOISER,
      QWEN_TEXT,
      QWEN_ROOT + '/text_encoder/model.safetensors',
      QWEN_ROOT + '/vae/diffusion_pytorch_model.safetensors',
    ],
  }
}
