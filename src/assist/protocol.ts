import models from './models.json' with { type: 'json' }

export type AssistTask = keyof typeof models
export type AssistModel = {
  name: string
  id: string
  revision: string
  license: string
  sizeBytes: number
  sha256: Readonly<Record<string, string>>
}
export const ASSIST_MODELS: Readonly<Record<AssistTask, AssistModel>> = models
export type AssistProgress = { label: string; fraction?: number }
export type AssistResult = { task: AssistTask; text?: string; image?: Blob; mask?: Blob }
export type AssistInput = {
  task: AssistTask
  image?: Blob
  text?: string
  samples?: Float32Array
  maxNewTokens?: number
}
export type AssistEvent = { progress: AssistProgress } | { result: AssistResult } | { error: string }
/** Only these authored messages may be shown outside the worker. */
export class AssistError extends Error {}
export const partSize = 4 * 1024 * 1024

export function tidyDraft(raw: string) {
  const text = raw.trim()
  if (!text) throw new AssistError('No text came back. Try another prompt or image.')
  // A short generation budget sometimes stops in the middle of a word.
  const complete = text.match(/^([\s\S]*[.!?])(?:\s+[^.!?]*)?$/u)
  return complete?.[1] || text + '…'
}

export function cacheName(task: AssistTask) {
  if (!Object.hasOwn(ASSIST_MODELS, task)) throw Error('Choose a supported tool.')
  return 'modiff-assist-' + task + '-v1'
}

// This inventory is for presentation. The worker still verifies every file's
// digest on read. Transformers.js 4.3.2 uses the bundled template for SmolVLM.
export function cachedFiles(task: AssistTask, urls: string[]) {
  if (!urls.length) return
  const model = ASSIST_MODELS[task]
  const root = 'https://huggingface.co/' + model.id + '/resolve/' + model.revision + '/'
  const keys = new Set(urls)
  const complete = Object.keys(model.sha256).every(
    (path) => (task === 'caption' && path === 'chat_template.json') || keys.has(root + path),
  )
  return complete ? 'Cached on device' : 'Partial download'
}
