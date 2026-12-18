// Source pixels are cropped before rotation. Output dimensions and flips use
// the orientation the user sees. A preview uses the same draw path as export.
export const initialEdit = {
  aspect: 0,
  x: 50,
  y: 50,
  zoom: 100,
  turns: 0,
  flipX: false,
  flipY: false,
  brightness: 100,
  contrast: 100,
  grayscale: 0,
}
export type Edit = typeof initialEdit

export function supportedSize(width: number, height: number) {
  return [width, height].every((n) => Number.isInteger(n) && n >= 1 && n <= 8192) && width * height <= 16777216
}

export function frame(width: number, height: number, edit: Edit) {
  const ratio = edit.aspect || width / height
  const scale = 100 / edit.zoom
  const w = Math.max(1, Math.round(Math.min(width, height * ratio) * scale))
  const h = Math.max(1, Math.round(Math.min(height, width / ratio) * scale))
  return {
    x: Math.round(((width - w) * edit.x) / 100),
    y: Math.round(((height - h) * edit.y) / 100),
    w,
    h,
    width: edit.turns % 2 ? h : w,
    height: edit.turns % 2 ? w : h,
  }
}

export function render(canvas: HTMLCanvasElement, image: ImageBitmap, edit: Edit, width: number, height: number) {
  if (!supportedSize(width, height)) throw Error('Choose a smaller output size.')
  const crop = frame(image.width, image.height, edit)
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) throw Error('This browser could not prepare the image.')
  const w = edit.turns % 2 ? height : width
  const h = edit.turns % 2 ? width : height
  context.imageSmoothingQuality = 'high'
  context.translate(width / 2, height / 2)
  context.scale(edit.flipX ? -1 : 1, edit.flipY ? -1 : 1)
  context.rotate((edit.turns * Math.PI) / 2)
  if (edit.brightness !== 100 || edit.contrast !== 100 || edit.grayscale !== 0) {
    if (!('filter' in context)) throw Error('This browser does not support image filters.')
    context.filter =
      'brightness(' + edit.brightness + '%) contrast(' + edit.contrast + '%) grayscale(' + edit.grayscale + '%)'
  }
  context.drawImage(image, crop.x, crop.y, crop.w, crop.h, -w / 2, -h / 2, w, h)
}
