// Host and same-origin Studio exchange an editable selection and review data only.
// A message cannot supply a model URL, invoke a worker, or grant download consent.
import { INVITE } from './edition.ts'
const commonTasks = {
  text_to_image: 'WebGPU',
  depth_estimation: 'CPU',
  image_to_text: 'CPU',
  text_to_video: 'WebGPU',
  text_to_audio: 'WebGPU',
} as const
export const browserTasks = {
  ...commonTasks,
  ...(!INVITE && { edit_image: 'WebGPU', multi_image_reference_edit: 'WebGPU' } as const),
} as const
export type BrowserTask = keyof typeof browserTasks
// Keep the graph transaction, review and worker on the same video preset.
export const videoPreset = { width: 512, height: 288, frames: 17, fps: 16, steps: 30 } as const
export const videoSummary = `${videoPreset.width} × ${videoPreset.height} · ${videoPreset.frames} frames at ${videoPreset.fps} fps`
export function isBrowserTask(task: unknown): task is BrowserTask {
  return typeof task === 'string' && Object.prototype.hasOwnProperty.call(browserTasks, task)
}
export type MediaJob = { prompt: string; seed: number; steps: number } & (
  | { task: 'text_to_video'; negativePrompt: string; width: number; height: number; frames: number; fps: number }
  | { task: 'text_to_audio'; lyrics: string; duration: number }
  | { task: 'edit_image'; inputNodeId: string; file: string; image?: File; width: number; height: number }
  | {
      task: 'multi_image_reference_edit'
      inputNodeId: string
      files: string[]
      images?: File[]
      width: number
      height: number
    }
)
export function isMediaJob<T extends { task: BrowserTask }>(
  value: T,
): value is Extract<T, { task: MediaJob['task'] }> {
  return (
    value.task === 'text_to_video' ||
    value.task === 'text_to_audio' ||
    (!INVITE && (value.task === 'edit_image' || value.task === 'multi_image_reference_edit'))
  )
}
export function mediaFormat(task: MediaJob['task']) {
  return task === 'text_to_video'
    ? { ext: 'mp4', type: 'video/mp4' }
    : task === 'text_to_audio'
      ? { ext: 'wav', type: 'audio/wav' }
      : { ext: 'png', type: 'image/png' }
}
export type BrowserOption = {
  name: string
  repo: string
  bytes: string
  savedBytes?: number
  cached: boolean
  status: string
  runtime: string
  blocked?: string
}
export type WebRun = {
  token: string
  tabId: string
  modelNodeId: string
  outputNodeId: string
} & (
  | MediaJob
  | { task: 'text_to_image'; prompt: string; width: number; height: number; steps: number; seed: number }
  | { task: 'depth_estimation'; inputNodeId: string; file: string; image?: File }
  | {
      task: 'image_to_text'
      inputNodeId: string
      file: string
      image?: File
      prompt: string
      maxNewTokens: number
    }
)
export type BrowserInventory = Record<keyof typeof commonTasks, BrowserOption> &
  Partial<Record<Exclude<BrowserTask, keyof typeof commonTasks>, BrowserOption>>
export type WebRunner = {
  sync(models: BrowserInventory): void
  review(): WebRun
  progress(status: string): void
  display(token: string, image: Blob): boolean
  displayText(token: string, text: string): boolean
  displayMedia(token: string, blob: Blob): boolean
}
