/** Reviewed public checkpoint. Never resolve a model name, URL or revision from user input. */
export const MODEL = Object.freeze({
  id: 'prism-ml/bonsai-image-ternary-4B-mlx-2bit',
  revision: '2c24c81b934a658ba5590cf39088ba929985b4a8',
  sizeBytes: 3_900_000_000, // Approximate transfer size published by Hugging Face
  width: 1024,
  height: 1024,
  steps: 4,
  name: 'Bonsai Image 2-bit',
  license: 'Apache-2.0',
})

export type GenerationProgress = {
  stage: 'checking' | 'loading' | 'generating' | 'decoding' | 'ready'
  label: string
  fraction?: number
  loadedBytes?: number
}

export const PRESETS = [
  { pixels: 512, label: 'Fast' },
  { pixels: 768, label: 'Balanced' },
  { pixels: 1024, label: 'Quality' },
] as const
export function isOutputSize(value: unknown): value is number {
  return PRESETS.some(({ pixels }) => value === pixels)
}
export type Run = { type: 'run'; prompt: string; seed: number; size?: number }
export type Command = Run | { type: 'stop' }
export type Reply =
  | { type: 'progress'; progress: GenerationProgress }
  | { type: 'result'; image: Blob }
  | { type: 'error'; message: string; gpu?: boolean }
  | { type: 'stopped' }
