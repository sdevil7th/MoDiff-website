export const paths = {
  playground: '/playground/',
  library: '/library/',
  models: '/models/',
  studio: '/app/',
  examples: '/examples/',
  install: '/get-started/',
} as const
export type Page = keyof typeof paths

export function currentPage(path: string): Page | undefined {
  const trimmed = path.replace(/\/index\.html$/, '/').replace(/\/?$/, '/')
  if (trimmed === '/') return 'studio'
  return (Object.keys(paths) as Page[]).find((k) => paths[k] === trimmed)
}

export function seedValue(input: string): number | undefined {
  if (!/^\d{1,10}$/.test(input)) return undefined
  const n = Number(input)
  return n <= 4294967295 ? n : undefined
}

export const randomSeed = () => String(crypto.getRandomValues(new Uint32Array(1))[0])
export const byteSize = (n: number) => (n < 1e9 ? Math.round(n / 1e6) + ' MB' : (n / 1e9).toFixed(1) + ' GB')
export function safeName(id: string) {
  return 'modiff-' + id.replace(/[^a-z0-9-]/gi, '-').slice(0, 80) + '.png'
}

export type Picture = {
  id: string
  title: string
  prompt: string
  alt: string
  src: string
  width: number
  height: number
  model: string
  seed?: number
  source?: string
  credit?: string
  blob?: Blob
}

// Preserve the bytes of a converted gallery picture across download, insertion
// and embedding. A second lossy source decode can round some pixels differently.
let lastGalleryPng: { href: string; result: Promise<Blob> } | undefined

export async function pngFile(picture: Picture): Promise<Blob> {
  if (picture.blob?.type === 'image/png') return picture.blob
  const url = new URL(picture.src, location.href)
  if (url.origin !== location.origin || !url.pathname.startsWith('/gallery/'))
    throw Error('Choose an image from this gallery.')
  if (lastGalleryPng?.href === url.href) return lastGalleryPng.result
  const result = convertToPng(url)
  lastGalleryPng = { href: url.href, result }
  try {
    return await result
  } catch (error) {
    if (lastGalleryPng?.result === result) lastGalleryPng = undefined
    throw error
  }
}

async function convertToPng(url: URL): Promise<Blob> {
  const img = new Image()
  // On Static Spaces the full-size image may redirect to the Hub CDN.
  // Anonymous CORS keeps the resulting canvas readable for PNG export.
  img.crossOrigin = 'anonymous'
  img.src = url.href
  await img.decode()
  if (!(img.naturalWidth && img.naturalHeight) || img.naturalWidth * img.naturalHeight > 16777216)
    throw Error('This preview cannot be exported.')
  const canvas = document.createElement('canvas')
  canvas.width = img.naturalWidth
  canvas.height = img.naturalHeight
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw Error('Could not prepare that image.')
  ctx.drawImage(img, 0, 0)
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(Error('PNG conversion failed.'))), 'image/png'),
  )
}

export function downloadFile(blob: Blob, name: string) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000)
}

export function studioEvent(
  event: Pick<MessageEvent, 'origin' | 'source' | 'data'>,
  origin: string,
  frame: Window | null | undefined,
) {
  if (!frame || event.origin !== origin || event.source !== frame || !event.data) return
  const type = event.data.type
  const valid = [
    'modiff:studio-ready',
    'modiff:studio-error',
    'modiff:generate',
    'modiff:prompt',
    'modiff:image',
    'modiff:insert',
    'modiff:inventory',
    'modiff:review',
    'modiff:stop',
    'modiff:models',
    'modiff:library',
    'modiff:export',
  ] as const
  return valid.find((t) => t === type)
}
