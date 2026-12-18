import {
  AutoModelForImageTextToText,
  AutoProcessor,
  RawImage,
  Tensor,
  env,
  pipeline,
} from '@huggingface/transformers'
import wasm from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url'
import mjs from 'onnxruntime-web/ort-wasm-simd-threaded.mjs?url'
import {
  ASSIST_MODELS,
  AssistError,
  tidyDraft,
  type AssistInput,
  type AssistResult,
  type AssistEvent,
  type AssistProgress,
} from './protocol.ts'
import { checkpointFetch } from './checkpoint.ts'
import { annotate, combineMask } from './vision.ts'
import { hostedRuntime } from './wasm-runtime.ts'

const send = (message: AssistEvent) => self.postMessage(message)
const progress = (progress: AssistProgress) => send({ progress })

async function prepareImage(blob: Blob, mode?: 'segment' | 'detect' | 'ocr') {
  const bitmap = await createImageBitmap(blob).catch(() => {
    throw new AssistError('This image could not be decoded. Choose a PNG, JPEG or WebP file.')
  })
  try {
    const { width, height } = bitmap
    const maxAspect = mode === 'ocr' ? 16 : 4
    if (width * height > 16_777_216 || width / height > maxAspect || height / width > 4)
      throw new AssistError(
        'Use an image up to 16 megapixels and an aspect ratio between 1:4 and ' + maxAspect + ':1.',
      )
    const ratio = Math.min(1, 1024 / Math.max(width, height))
    const canvas = new OffscreenCanvas(
      Math.max(1, Math.round(width * ratio)),
      Math.max(1, Math.round(height * ratio)),
    )
    const context = canvas.getContext('2d')!
    if (mode === 'ocr') {
      context.fillStyle = 'white'
      context.fillRect(0, 0, canvas.width, canvas.height)
    }
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    const source = RawImage.fromCanvas(canvas)
    return mode === 'segment' || mode === 'detect' ? source.rgba() : source.rgb()
  } finally {
    bitmap.close()
  }
}

async function run(
  { task, text, image, samples, maxNewTokens }: AssistInput,
  failed: (message: string) => void,
): Promise<AssistResult> {
  const entry = ASSIST_MODELS[task]
  const backend = env.backends.onnx.wasm!
  backend.numThreads = 1
  const runtime = new URL(wasm, location.href)
  backend.wasmPaths = { wasm: runtime.href, mjs: new URL(mjs, location.href).href }
  const binary = await hostedRuntime(runtime, progress)
  if (binary) backend.wasmBinary = binary
  env.allowLocalModels = false
  // Some upstream helpers resolve config.json before forwarding the chosen
  // revision. Force every request through the same immutable root.
  env.remotePathTemplate = '{model}/resolve/' + entry.revision + '/'
  env.useBrowserCache = false
  env.useWasmCache = false
  const download = checkpointFetch(task, progress)
  env.fetch = async (input: string | URL, init?: RequestInit) => {
    try {
      return await download(input, init)
    } catch (error) {
      // Retain only our own safe message if the pipeline wraps the failure.
      if (error instanceof AssistError) failed(error.message)
      throw error
    }
  }
  const settings = { device: 'wasm', dtype: 'q8', revision: entry.revision } as const
  progress({ label: 'Loading ' + entry.name })
  if (task === 'segment') {
    const input = await prepareImage(image!, 'segment')
    const segment = await pipeline('image-segmentation', entry.id, settings)
    progress({ label: 'Separating foreground and background' })
    const [{ mask }] = await segment(input.clone().rgb())
    if (mask.width !== input.width || mask.height !== input.height || mask.channels !== 1)
      throw new AssistError('The foreground mask does not match this image.')
    combineMask(input.data, mask.data)
    return { task, image: await input.toBlob('image/png'), mask: await mask.rgb().toBlob('image/png') }
  }
  if (task === 'detect') {
    const input = await prepareImage(image!, 'detect')
    const detect = await pipeline('object-detection', entry.id, settings)
    progress({ label: 'Finding common objects' })
    const objects = await detect(input.clone().rgb(), { threshold: 0.5 })
    const canvas = input.toCanvas() as OffscreenCanvas
    const labels = annotate(canvas, objects)
    return { task, text: labels.join(', '), image: await canvas.convertToBlob({ type: 'image/png' }) }
  }
  if (task === 'ocr') {
    const input = await prepareImage(image!, 'ocr')
    const readText = await pipeline('image-to-text', entry.id, settings)
    progress({ label: 'Reading one line of text' })
    const [line] = await readText(input, { max_new_tokens: 64, do_sample: false })
    const text = line?.generated_text.trim()
    if (!text) throw new AssistError('No text recognized. Crop to a single, clear line of handwriting.')
    return { task, text }
  }
  if (task === 'depth') {
    const input = await prepareImage(image!)
    const estimate = await pipeline('depth-estimation', entry.id, settings)
    progress({ label: 'Estimating relative depth' })
    const { depth } = await estimate(input)
    // The ONNX model returns relative inverse depth. MoDiff previews use dark near, light far.
    for (let i = 0; i < depth.data.length; i++) depth.data[i] = 255 - depth.data[i]
    return { task, image: await depth.rgb().toBlob('image/png') }
  }
  if (task === 'suggest') {
    const suggest = await pipeline('text-generation', entry.id, settings)
    progress({ label: 'Drafting a suggestion' })
    const [reply] = await suggest(
      [
        {
          role: 'system',
          content:
            'Write short visual prompts for an image generator. Preserve the requested subject and scene, adding lighting, colors and composition. Output just the image description.',
        },
        { role: 'user', content: 'Describe this scene in two vivid sentences: ' + text! },
      ],
      { max_new_tokens: 72, do_sample: false, repetition_penalty: 1.12 },
    )
    return { task, text: tidyDraft(String(reply.generated_text.at(-1)?.content ?? '')) }
  }
  if (task === 'transcribe') {
    const listen = await pipeline('automatic-speech-recognition', entry.id, settings)
    progress({ label: 'Transcribing speech' })
    const transcript = await listen(samples!, { task: 'transcribe', max_new_tokens: 208 })
    return { task, text: transcript.text.trim() }
  }
  const input = await prepareImage(image!)
  const [processor, model] = await Promise.all([
    AutoProcessor.from_pretrained(entry.id, settings),
    AutoModelForImageTextToText.from_pretrained(entry.id, settings),
  ])
  progress({ label: 'Describing image' })
  const prompt = processor.apply_chat_template(
    [
      {
        role: 'user',
        content: [
          { type: 'image' },
          {
            type: 'text',
            text:
              text?.trim() ||
              'In one short sentence, describe the main subject, its colors, and the surroundings.',
          },
        ],
      },
    ],
    { add_generation_prompt: true, tokenize: false },
  )
  const inputs = await processor(prompt, input, { do_image_splitting: false })
  const output = await model.generate({
    ...inputs,
    max_new_tokens: maxNewTokens ?? 80,
    do_sample: false,
    repetition_penalty: maxNewTokens === undefined ? 1.1 : 1,
  })
  if (!(output instanceof Tensor)) throw Error('No caption was returned.')
  const suffix = output.slice(null, [inputs.input_ids.dims[1], null])
  const answer = processor.batch_decode(suffix, { skip_special_tokens: true })[0].trim()
  if (!answer) throw new AssistError('No caption came back. Try a longer answer or a different prompt.')
  // Studio must preserve answers such as one-word labels without punctuation.
  return { task, text: maxNewTokens === undefined ? tidyDraft(answer) : answer }
}

self.onmessage = async ({ data }: MessageEvent<AssistInput>) => {
  let downloadError: string | undefined
  try {
    const result = await run(data, (message) => {
      downloadError = message
    })
    if (!result.text && !result.image) throw new AssistError('No speech detected. Try a clearer recording.')
    send({ result })
  } catch (error) {
    send({
      error:
        error instanceof AssistError
          ? error.message
          : (downloadError ??
            'Could not run the tool. Check the file, internet connection and available memory, then try again.'),
    })
  }
}
