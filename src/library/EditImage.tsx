import { useEffect, useRef, useState } from 'react'
import { Crop, FlipHorizontal2, FlipVertical2, RotateCw, RotateCcw } from 'lucide-react'
import { Modal } from '../Generator'
import { pngFile } from '../core'
import type { Picture } from '../core'
import { frame, initialEdit, render, supportedSize } from './transform'
import type { Edit } from './transform'

type Props = { picture: Picture; onApply: (picture: Picture) => void; disabled?: boolean }
export function EditImage({ picture, onApply, disabled }: Props) {
  const [open, setOpen] = useState<Picture>()
  return (
    <>
      <button
        className="icon"
        title="Edit image"
        aria-label="Edit image"
        disabled={disabled}
        onClick={() => setOpen(picture)}
      >
        <Crop />
      </button>
      {open && <Editor picture={open} onApply={onApply} close={() => setOpen(undefined)} />}
    </>
  )
}

function Slider({
  label,
  value,
  change,
  min = 0,
  max = 100,
}: {
  label: string
  value: number
  change: (n: number) => void
  min?: number
  max?: number
}) {
  return (
    <label className="lib-slider">
      <span>{label}</span>
      <input
        type="range"
        aria-label={label}
        min={min}
        max={max}
        value={value}
        onChange={(e) => change(e.target.valueAsNumber)}
      />
      <span>{value}%</span>
    </label>
  )
}

function Editor({ picture, onApply, close }: Props & { close: () => void }) {
  const [image, setImage] = useState<ImageBitmap>()
  const [edit, setEdit] = useState(initialEdit)
  const [locked, setLocked] = useState(true)
  const [size, setSize] = useState<{ width: string; height: string }>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const active = useRef(false)
  const preview = useRef<HTMLCanvasElement>(null)
  const filters = typeof CanvasRenderingContext2D !== 'undefined' && 'filter' in CanvasRenderingContext2D.prototype
  const crop = frame(picture.width, picture.height, edit)
  const width = Number(size?.width ?? crop.width)
  const height = Number(size?.height ?? crop.height)
  const valid = supportedSize(width, height)
  useEffect(() => {
    let source: ImageBitmap | undefined
    let stale = false
    active.current = true
    async function decode() {
      if (!supportedSize(picture.width, picture.height)) throw Error('Unsupported source size.')
      const bitmap = await createImageBitmap(await pngFile(picture))
      if (stale || bitmap.width !== picture.width || bitmap.height !== picture.height) {
        bitmap.close()
        throw Error('Source size changed.')
      }
      source = bitmap
      setImage(source)
    }
    decode().catch(() => {
      if (!stale) setError('Cannot open this image. Try another PNG.')
    })
    return () => {
      active.current = false
      stale = true
      source?.close()
    }
  }, [picture])

  useEffect(() => {
    if (!image || !preview.current || !valid) return
    const canvas = preview.current
    const scale = Math.min(1, 1200 / Math.max(width, height))
    const draw = requestAnimationFrame(() => {
      try {
        render(
          canvas,
          image,
          edit,
          Math.max(1, Math.round(width * scale)),
          Math.max(1, Math.round(height * scale)),
        )
      } catch {
        setError('Could not prepare the preview. Try a smaller image.')
      }
    })
    return () => cancelAnimationFrame(draw)
  }, [image, edit, width, height, valid])

  function adjust(fields: Partial<Edit>) {
    const next = { ...edit, ...fields }
    if (size) {
      if (fields.turns !== undefined) setSize({ width: size.height, height: size.width })
      else if (locked && (fields.aspect !== undefined || fields.zoom !== undefined)) {
        const box = frame(picture.width, picture.height, next)
        setSize({
          ...size,
          height: String(Math.max(1, Math.round((Number(size.width) * box.height) / box.width))),
        })
      }
    }
    setEdit(next)
    setError('')
  }
  function resize(key: 'width' | 'height', value: string, lock = locked) {
    const next = size ?? { width: String(width), height: String(height) }
    const other = key === 'width' ? 'height' : 'width'
    const linked = Math.max(1, Math.round((Number(value) * crop[other]) / crop[key]))
    setSize({ ...next, [key]: value, [other]: lock && value ? String(linked) : next[other] })
    setError('')
  }

  async function apply() {
    if (busy || !image || !valid) return
    setBusy(true)
    try {
      const canvas = document.createElement('canvas')
      render(canvas, image, edit, width, height)
      const file = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
      if (!active.current) return
      if (!file || file.size > 16777216) throw Error('Use a smaller image to keep the PNG under 16 MiB.')
      onApply({
        id: crypto.randomUUID(),
        src: URL.createObjectURL(file),
        blob: file,
        width,
        height,
        model: 'Edited copy',
        title: 'Edited image',
        alt: picture.alt,
        prompt: picture.prompt,
        credit: picture.credit,
      })
      close()
    } catch (e) {
      if (active.current) {
        setBusy(false)
        setError(e instanceof Error ? e.message : 'Could not apply edits. Try a smaller size.')
      }
    }
  }

  return (
    <Modal title="Edit image" close={close} wide>
      <div className="lib-edit">
        <div className="lib-preview">
          <canvas ref={preview} aria-label="Image preview" hidden={!image} />
          {!image && <small>{error || 'Opening image…'}</small>}
          {valid && image && (
            <small>
              {width} × {height} px
            </small>
          )}
        </div>
        <fieldset disabled={busy || !image}>
          <div className="row">
            <div className="lib-geometry">
              <button
                className="icon"
                title="Rotate left"
                aria-label="Rotate left"
                onClick={() => adjust({ turns: (edit.turns + 3) % 4 })}
              >
                <RotateCcw />
              </button>
              <button
                className="icon"
                title="Rotate right"
                aria-label="Rotate right"
                onClick={() => adjust({ turns: (edit.turns + 1) % 4 })}
              >
                <RotateCw />
              </button>
              <button
                className="icon"
                title="Flip horizontal"
                aria-label="Flip horizontal"
                aria-pressed={edit.flipX}
                onClick={() => adjust({ flipX: !edit.flipX })}
              >
                <FlipHorizontal2 />
              </button>
              <button
                className="icon"
                title="Flip vertical"
                aria-label="Flip vertical"
                aria-pressed={edit.flipY}
                onClick={() => adjust({ flipY: !edit.flipY })}
              >
                <FlipVertical2 />
              </button>
            </div>
            <button
              className="lib-revert"
              onClick={() => {
                setEdit(initialEdit)
                setSize(undefined)
                setLocked(true)
                setError('')
              }}
            >
              Reset
            </button>
          </div>
          <label className="row">
            Crop ratio
            <select value={edit.aspect} onChange={(e) => adjust({ aspect: Number(e.target.value) })}>
              <option value={0}>Original</option>
              <option value={1}>Square</option>
              <option value={4 / 3}>4 ∶ 3</option>
              <option value={3 / 4}>3 ∶ 4</option>
              <option value={16 / 9}>16 ∶ 9</option>
              <option value={9 / 16}>9 ∶ 16</option>
            </select>
          </label>
          <Slider label="Zoom" value={edit.zoom} min={100} max={400} change={(zoom) => adjust({ zoom })} />
          {crop.w < picture.width && <Slider label="Crop X" value={edit.x} change={(x) => adjust({ x })} />}
          {crop.h < picture.height && <Slider label="Crop Y" value={edit.y} change={(y) => adjust({ y })} />}
          <div className="lib-size">
            <label>
              Width (px)
              <input
                value={size?.width ?? width}
                type="number"
                min="1"
                max="8192"
                onChange={(e) => resize('width', e.target.value)}
              />
            </label>
            <label>
              Height (px)
              <input
                value={size?.height ?? height}
                type="number"
                min="1"
                max="8192"
                onChange={(e) => resize('height', e.target.value)}
              />
            </label>
          </div>
          <label className="lib-auto">
            <input
              type="checkbox"
              checked={locked}
              onChange={(e) => {
                setLocked(e.target.checked)
                if (e.target.checked) resize('width', String(width), true)
              }}
            />
            Keep aspect ratio
          </label>
          {filters && (
            <div className="lib-tones">
              <Slider
                label="Brightness"
                value={edit.brightness}
                max={200}
                change={(brightness) => adjust({ brightness })}
              />
              <Slider
                label="Contrast"
                value={edit.contrast}
                max={200}
                change={(contrast) => adjust({ contrast })}
              />
              <Slider label="Grayscale" value={edit.grayscale} change={(grayscale) => adjust({ grayscale })} />
            </div>
          )}
        </fieldset>
      </div>
      {!valid && <p role="alert">Use whole numbers from 1 to 8192 and up to 16 megapixels.</p>}
      {error && <p role="alert">{error}</p>}
      <div className="controls lib-footer">
        <span>Applies to a new copy</span>
        <button className="outline" onClick={close}>
          Cancel
        </button>
        <button className="gold" disabled={!!error || !valid || !image || busy} onClick={apply}>
          {busy ? 'Applying…' : 'Apply edits'}
        </button>
      </div>
    </Modal>
  )
}
