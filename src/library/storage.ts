import type { Picture } from '../core.ts'
import { pngFile } from '../core.ts'
import { supportedSize } from './transform.ts'

const storeName = 'images'
export const preference = 'modiff.library.autosave.v1'

export type Entry = {
  id: string
  title: string
  prompt: string
  originalPrompt: string
  model: string
  width: number
  height: number
  seed?: number
  credit?: string
  created: number
  revision: number
  blob: Blob
}

function textWithin(value: unknown, max: number) {
  return typeof value === 'string' && value.length <= max
}

// Store only plain fields and the original PNG. Its embedded metadata remains opaque.
export async function validEntry(value: unknown) {
  if (!value || typeof value !== 'object') return false
  const v = value as Partial<Entry>
  if (
    typeof v.id !== 'string' ||
    !/^[a-f0-9-]{36}$/.test(v.id) ||
    !textWithin(v.title, 80) ||
    !textWithin(v.prompt, 1200) ||
    !textWithin(v.originalPrompt, 1200) ||
    !textWithin(v.model, 150) ||
    (v.credit !== undefined && !textWithin(v.credit, 300)) ||
    typeof v.created !== 'number' ||
    !Number.isFinite(new Date(v.created).valueOf()) ||
    !Number.isSafeInteger(v.revision) ||
    (v.seed !== undefined && !(Number.isInteger(v.seed) && v.seed >= 0 && v.seed <= 0xffffffff)) ||
    typeof v.width !== 'number' ||
    typeof v.height !== 'number' ||
    !supportedSize(v.width, v.height) ||
    !(v.blob instanceof Blob)
  )
    return false
  const size = await pngSize(v.blob)
  return size?.width === v.width && size.height === v.height
}

// Reject oversized dimensions before asking the browser to decode a local file.
export async function pngSize(blob: Blob) {
  if (blob.type !== 'image/png' || blob.size < 24 || blob.size > 16777216) return
  const header = new DataView(await blob.slice(0, 24).arrayBuffer())
  if (
    header.getUint32(0) !== 0x89504e47 ||
    header.getUint32(4) !== 0x0d0a1a0a ||
    header.getUint32(8) !== 13 ||
    header.getUint32(12) !== 0x49484452
  )
    return
  const width = header.getUint32(16),
    height = header.getUint32(20)
  if (supportedSize(width, height)) return { width, height }
}

export async function entry(picture: Picture, title = picture.title, prompt = picture.prompt): Promise<Entry> {
  const { width, height, model, credit, seed } = picture
  const item: Entry = {
    id: crypto.randomUUID(),
    title: title.trim(),
    prompt,
    originalPrompt: picture.prompt,
    width,
    height,
    model,
    credit,
    seed,
    created: Date.now(),
    revision: 1,
    blob: await pngFile(picture),
  }
  if (!(await validEntry(item)))
    throw Error('Use a PNG under 16 MiB and 16 megapixels with a prompt of up to 1,200 characters.')
  return item
}

function transaction(mode: IDBTransactionMode, start: (store: IDBObjectStore) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    if (!globalThis.indexedDB) return reject(Error('Library needs browser storage. Download the PNG to keep it.'))
    let blocked = false
    const request = indexedDB.open('modiff.website.library', 1)
    request.onupgradeneeded = () => request.result.createObjectStore(storeName, { keyPath: 'id' })
    request.onblocked = () => {
      blocked = true
      reject(Error('Close other MoDiff tabs and try again.'))
    }
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const db = request.result
      if (blocked) return db.close()
      try {
        const tx = db.transaction(storeName, mode)
        tx.oncomplete = () => resolve()
        tx.onabort = () =>
          reject(tx.error || Error('This picture changed in another tab. Refresh Library and try again.'))
        start(tx.objectStore(storeName))
      } catch (error) {
        reject(error)
      } finally {
        db.close()
      }
    }
  })
}

export async function entries() {
  let records: unknown[] = []
  await transaction('readonly', (store) => {
    const query = store.getAll()
    query.onsuccess = () => {
      records = query.result
    }
  })
  const valid: Entry[] = []
  for (const item of records) if (await validEntry(item)) valid.push(item as Entry)
  return { items: valid.sort((a, b) => b.created - a.created), skipped: records.length - valid.length }
}

export async function save(picture: Picture, title?: string, prompt?: string) {
  const item = await entry(picture, title, prompt)
  await transaction('readwrite', (store) => store.add(item))
}

// Preserve the source prompt and bytes even after editing the reusable draft.
// Guard writes against deletion or a newer revision in another tab.
export async function update(item: Entry, fields: { title: string; prompt: string } | null) {
  const next = fields ? { ...item, ...fields, revision: item.revision + 1 } : null
  if (next && !(await validEntry(next))) throw Error('Check the picture title and prompt.')
  await transaction('readwrite', (store) => {
    const existing = store.get(item.id)
    existing.onsuccess = () => {
      if (existing.result?.revision !== item.revision) return store.transaction.abort()
      if (next) store.put(next)
      else store.delete(item.id)
    }
  })
}

export function storageFailure(error: unknown) {
  if (error instanceof DOMException) {
    if (error.name === 'QuotaExceededError')
      return 'Library is full. Download the PNG or delete saved images to free space.'
    return 'Cannot access Library. Check browser storage or download the PNG.'
  }
  return error instanceof Error ? error.message : 'Could not save this image. Download the PNG instead.'
}
