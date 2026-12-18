export const UPSCALE_MODEL = Object.freeze({
  enabled: true,
  name: 'Kandinsky ImageSR 2.0 Q8',
  id: 'kandinskylab/Kandinsky-ImageSR-2.0-GGUF',
  revision: 'a7404c7cee2ea0d3dc216dd181102543dc906f5c',
  file: 'Kandinsky-ImageSR-2.0-x1-Q8_0.gguf',
  base: 'kandinskylab/Kandinsky-ImageSR-2.0-Diffusers',
  baseRevision: '0e5c9b4aeab2e9aa5eb2224f4b910187a70f942d',
  sizeBytes: 4_411_174_010,
  license: 'MIT',
})
export const baseRoot = 'https://huggingface.co/' + UPSCALE_MODEL.base + '/resolve/' + UPSCALE_MODEL.baseRevision
export const weights =
  'https://huggingface.co/' + UPSCALE_MODEL.id + '/resolve/' + UPSCALE_MODEL.revision + '/' + UPSCALE_MODEL.file
export const vae = baseRoot + '/vae/diffusion_pytorch_model.safetensors'
export const configFiles = [
  'modular_model_index.json',
  'scheduler/scheduler_config.json',
  'transformer/config.json',
  'vae/config.json',
  'vae/diffusion_pytorch_model.safetensors.index.json',
].map((name) => baseRoot + '/' + name)
export type UpscaleFactor = 1 | 2 | 4
export type UpscaleProgress = { label: string; fraction?: number }
export type UpscaleInput = { image: Blob; factor: UpscaleFactor; creativity?: number }
export type UpscaleResult = { image: Blob; width: number; height: number }
export type Reply = { result: UpscaleResult } | { error: string; gpu?: boolean } | { progress: UpscaleProgress }
export function bounds(width: number, height: number, factor: UpscaleFactor) {
  const max = Math.max(width, height)
  if (![1, 2, 4].includes(factor)) throw Error('Choose 1×, 2× or 4×.')
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    Math.min(width, height) < 64 ||
    max > 1024 ||
    max * factor > 2048
  )
    throw Error(
      'Use a picture with sides from 64 to ' + Math.min(1024, 2048 / factor) + ' pixels for ' + factor + '×.',
    )
  return { width: width * factor, height: height * factor }
}
