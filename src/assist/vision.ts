type Pixels = Uint8Array | Uint8ClampedArray

// Keep previous transparency. The standalone mask always matches the final PNG's alpha.
export function combineMask(rgba: Pixels, mask: Pixels) {
  if (mask.length * 4 !== rgba.length) throw Error('Mask size mismatch')
  for (let i = 0; i < mask.length; i++) {
    const alpha = 4 * i + 3
    mask[i] = rgba[alpha] = Math.round((rgba[alpha] * mask[i]) / 255)
  }
}

type Detection = {
  label: string
  score: number
  box: { xmin: number; ymin: number; xmax: number; ymax: number }
}
export function annotations(detections: Detection[], width: number, height: number) {
  const clip = (n: number, edge: number) => Math.max(0, Math.min(n, edge))
  return detections
    .flatMap(({ label, score, box }) => {
      const x = clip(box.xmin, width),
        y = clip(box.ymin, height)
      const w = clip(box.xmax, width) - x,
        h = clip(box.ymax, height) - y
      if (!label || label === 'N/A' || !Number.isFinite(score) || !(w > 0 && h > 0)) return []
      return [{ label, score, x, y, w, h }]
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, 20)
}

export function annotate(canvas: OffscreenCanvas, detections: Detection[]) {
  const { width, height } = canvas
  const ctx = canvas.getContext('2d')!
  const font = Math.max(10, Math.round(Math.max(width, height) / 52))
  ctx.font = 'bold ' + font + 'px sans-serif'
  ctx.textBaseline = 'middle'
  ctx.lineWidth = Math.max(1, Math.round(font / 7))
  const boxes = annotations(detections, width, height)
  for (const { label, score, x, y, w, h } of boxes) {
    ctx.strokeStyle = '#ffd332'
    ctx.strokeRect(x, y, w, h)
    const title = label + ' ' + Math.round(score * 100) + '%'
    const tw = ctx.measureText(title).width + 12,
      th = font + 10
    const left = Math.max(0, Math.min(x, width - tw))
    const top = y >= th ? y - th : Math.max(0, Math.min(y, height - th))
    ctx.fillStyle = '#10141d'
    ctx.fillRect(left, top, tw, th)
    ctx.fillStyle = '#ffd332'
    ctx.fillText(title, left + 6, top + th / 2)
  }
  return [...new Set(boxes.map(({ label }) => label))]
}
