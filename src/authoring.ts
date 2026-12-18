import { pngSize } from './library/storage'
import type { Picture } from './core'
export type Choice = { nodeId: string; label: string; selected: boolean }
export type Draft = {
  token: string
  tabId: string
  title: string
  prompts: (Choice & { value: string })[]
  inputs: (Choice & { occupied: boolean })[]
}
export type Destination = { newWorkflow: true } | { token: string; nodeId: string }
export type Editor = {
  version: 1
  ready(): boolean
  inspect(): Draft
  readPrompt(token: string, nodeId: string): string
  addPng(image: Blob, destination: Destination): Promise<void>
  exportWorkflow(token: string): unknown
  exportPng(image: Blob, token: string): Promise<Blob>
}

export function authoring(frame: HTMLIFrameElement | null): Editor {
  const win = frame?.contentWindow as (Window & { modiffAuthoring?: Editor }) | null
  if (!win || win.location.origin !== location.origin || win.modiffAuthoring?.version !== 1)
    throw Error('Studio is still opening. Wait for the canvas and try again.')
  return win.modiffAuthoring
}
export function preferred(choices: Choice[]) {
  const selected = choices.filter((c) => c.selected)
  return selected.length === 1 ? selected[0].nodeId : choices.length === 1 ? choices[0].nodeId : ''
}

// Use only the frame's session PNG. No arbitrary path or URL is accepted.
export async function selectedImage(
  frame: HTMLIFrameElement | null,
  token: string,
  nodeId: string,
): Promise<Picture> {
  const current = authoring(frame)
  const read = (
    frame?.contentWindow as
      | (Window & {
          modiffReadImage?: (token: string, nodeId: string) => File
        })
      | null
  )?.modiffReadImage
  if (!read) throw Error('This Studio version cannot read a browser image.')
  const file = read(token, nodeId)
  const blob = new Blob([file], { type: file.type })
  const size = await pngSize(blob)
  if (!size) throw Error('Select a PNG up to 16 MiB and 16 megapixels.')
  if (current !== authoring(frame) || file !== read(token, nodeId))
    throw Error('Choose the current Media Input again.')
  return {
    id: crypto.randomUUID(),
    title: 'Studio image',
    alt: 'Selected Media Input',
    prompt: '',
    model: 'Media Input',
    blob,
    src: URL.createObjectURL(blob),
    ...size,
  }
}
export function problem(e: unknown) {
  return typeof e === 'object' && e && 'message' in e && typeof e.message === 'string'
    ? e.message.slice(0, 250)
    : 'This action could not finish. Review the current workflow and try again.'
}
