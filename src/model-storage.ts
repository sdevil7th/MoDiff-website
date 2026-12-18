import { ASSIST_MODELS, cacheName, cachedFiles, partSize, type AssistTask } from './assist/protocol.ts'
import { generationConfigs, generationWeights } from './generation/cache.ts'
import { configFiles, vae, weights } from './upscale/protocol.ts'

import { MEDIA_MODELS, type MediaKey } from './media/protocol.ts'
export type ModelKey = AssistTask | 'generate' | 'upscale' | MediaKey
export const mediaKeys = Object.keys(MEDIA_MODELS) as MediaKey[]
export const isMediaKey = (key: ModelKey): key is MediaKey => Object.hasOwn(MEDIA_MODELS, key)
export type ModelStorage = {
  status: string
  cached: boolean
  removable: boolean
  detail?: string
  savedBytes?: number
}
export type Inventory = {
  models: Partial<Record<ModelKey, ModelStorage>>
  estimate?: StorageEstimate
}

export function formatStorage(bytes?: number) {
  if (bytes === undefined || !Number.isFinite(bytes) || bytes < 0) return 'Unknown'
  if (bytes >= 1e9) return (bytes / 1e9).toFixed(2) + ' GB'
  if (bytes >= 1e6) return (bytes / 1e6).toFixed(1) + ' MB'
  if (bytes >= 1e3) return Math.round(bytes / 1e3) + ' KB'
  return Math.round(bytes) + ' B'
}

type Weight = { name: string; url: string; ranges?: readonly (readonly [number, number])[] }

// Diffusers.js preview.1 persists [pinned URL, start, exclusive end] keys.
// Merge the union without fetching model payloads or trusting arbitrary key shapes.
function rangeData(keys: unknown[], url: string, required?: Weight['ranges']) {
  const ranges: [number, number][] = []
  for (const key of keys) {
    if (!Array.isArray(key) || key.length !== 3 || key[0] !== url) continue
    const [, start, end] = key
    if (Number.isSafeInteger(start) && Number.isSafeInteger(end) && start >= 0 && start < end && end <= 5e9)
      ranges.push([start, end])
  }
  const merged: [number, number][] = []
  for (const [start, end] of ranges.sort((a, b) => a[0] - b[0])) {
    const last = merged.at(-1)
    if (last && start <= last[1]) last[1] = Math.max(last[1], end)
    else merged.push([start, end])
  }
  const bytes = merged.reduce((total, [start, end]) => total + end - start, 0)
  const covered = required?.every(([start, end]) => merged.some(([a, b]) => a <= start && b >= end))
  return { bytes, covered: covered ?? bytes > 0 }
}

export function rangeCoverage(keys: unknown[], url: string) {
  return rangeData(keys, url).bytes
}

const bonsai = 'bonsai-image-v1'
const routes = {
  generate: generationWeights.map((weight) => ({ ...weight, name: bonsai })),
  upscale: [
    { name: 'gguf-cache-v1', url: weights },
    { name: 'safetensors-cache-v1', url: vae },
  ],
}
const missing = { status: 'Download required', cached: false, removable: false }
const unknown = { status: 'Storage unavailable', cached: false, removable: false }

function value<T>(request: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

// A concurrent removal between databases() and open() must not recreate a store.
async function weightData({ name, url, ranges }: Weight) {
  const request = indexedDB.open(name)
  request.onupgradeneeded = () => request.transaction?.abort()
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    let blocked = false
    request.onsuccess = () => (blocked ? request.result.close() : resolve(request.result))
    request.onerror = () => reject(request.error)
    request.onblocked = () => {
      blocked = true
      reject(Error('Model storage is busy.'))
    }
  })
  try {
    const tx = db.transaction(['chunks', 'meta'], 'readonly')
    const range = IDBKeyRange.bound([url], [url, [], []])
    const [keys, meta] = await Promise.all([
      value(tx.objectStore('chunks').getAllKeys(range, 8192)),
      value(tx.objectStore('meta').getKey(url)),
    ])
    if (keys.length === 8192) throw Error('Unexpected chunk layout')
    const { bytes, covered } = rangeData(keys, url, ranges)
    return {
      bytes,
      present: keys.length > 0 || meta !== undefined,
      cached: meta !== undefined && covered,
    }
  } finally {
    db.close()
  }
}

async function existingCache(name: string) {
  if (!(await caches.has(name))) return
  return caches.open(name)
}
async function gpuStorage(kind: 'generate' | 'upscale'): Promise<ModelStorage> {
  const databases = await indexedDB.databases()
  const resources = routes[kind]
  const parts = await Promise.all(
    resources.map((resource) =>
      databases.some((db) => db.name === resource.name)
        ? weightData(resource)
        : { bytes: 0, present: false, cached: false },
    ),
  )
  const cache = await existingCache(kind === 'generate' ? bonsai : 'resource-cache-v1')
  const files = new Set((await cache?.keys())?.map(({ url }) => url))
  const configs = kind === 'generate' ? generationConfigs : configFiles
  const hasConfig = configs.some((url) => files.has(url))
  if (!hasConfig && !parts.some((part) => part.present)) return missing
  const bytes = parts.reduce((sum, p) => sum + p.bytes, 0)
  const count = parts.filter((part) => part.bytes > 0).length
  // Only the Studio generator has a qualified sparse weight manifest.
  // This reports local storage, not GPU readiness or offline kernel availability.
  const cached =
    parts.every((part) => part.cached) &&
    (kind === 'generate' ? configs.every((url) => files.has(url)) : hasConfig)
  return {
    cached,
    status: cached ? 'Weights in cache' : 'Partial download',
    savedBytes: bytes,
    detail: formatStorage(bytes) + ' in weight ranges · ' + count + ' of ' + resources.length + ' components',
    removable: true,
  }
}
async function cpuStorage(task: AssistTask): Promise<ModelStorage> {
  const cache = await existingCache(cacheName(task))
  if (!cache) return missing
  const requests = await cache.keys()
  if (!requests.length) return missing
  const model = ASSIST_MODELS[task]
  const root = 'https://huggingface.co/' + model.id + '/resolve/' + model.revision + '/'
  const staged = new Set<string>()
  const complete = new Set(requests.map(({ url }) => url))
  // Count only a contiguous prefix of a pinned, incomplete weight file.
  // This hint never marks a staged file executable. The worker checks its
  // parts and verifies the entire model against the pinned digest.
  for (const file of Object.keys(model.sha256)) {
    if (!file.endsWith('.onnx') || complete.has(root + file)) continue
    for (let start = 0; start + partSize <= model.sizeBytes; start += partSize) {
      const key = root + file + '?modiff-part=' + start
      if (!complete.has(key)) break
      staged.add(key)
    }
  }
  const files = await Promise.all(
    requests
      .filter(({ url }) => url.startsWith(root) && Object.hasOwn(model.sha256, url.slice(root.length)))
      .map(async (r) => {
        const response = await cache.match(r)
        const bytes = Number(response?.headers.get('Content-Length'))
        void response?.body?.cancel().catch(() => {})
        if (response?.ok && response.body && Number.isSafeInteger(bytes) && bytes > 0 && bytes <= model.sizeBytes)
          return { url: r.url, bytes }
      }),
  )
  const valid = files.filter((file) => file !== undefined)
  const status =
    cachedFiles(
      task,
      valid.map((file) => file.url),
    ) ?? 'Partial download'
  const count = valid.length
  const total = valid.reduce((sum, file) => sum + file.bytes, 0) + staged.size * partSize
  return {
    status,
    savedBytes: total,
    cached: status === 'Cached on device',
    removable: true,
    detail: staged.size
      ? formatStorage(total) + ' saved · Resume in this browser'
      : count
        ? formatStorage(total) + ' · ' + count + ' cached file' + (count === 1 ? '' : 's')
        : 'Unrecognized files in this cache',
  }
}

export async function readInventory(): Promise<Inventory> {
  const models: Inventory['models'] = {}
  const tasks = Object.keys(ASSIST_MODELS) as AssistTask[]
  const jobs: ModelKey[] = ['generate', 'upscale', ...tasks, ...mediaKeys]
  await Promise.all(
    jobs.map(async (key) => {
      try {
        if (isMediaKey(key)) {
          const info = await (await import('./media/index.ts')).readMediaCache(key)
          models[key] = info
          if ('savedBytes' in info && info.savedBytes)
            models[key].detail = formatStorage(info.savedBytes) + ' in weight ranges'
        } else models[key] = await (key === 'generate' || key === 'upscale' ? gpuStorage(key) : cpuStorage(key))
      } catch {
        models[key] = unknown
      }
    }),
  )
  const estimate = await navigator.storage?.estimate?.().catch(() => undefined)
  return { models, estimate }
}
