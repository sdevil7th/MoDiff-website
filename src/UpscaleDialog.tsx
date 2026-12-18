import { useEffect, useRef, useState } from 'react'
import { ArrowUpRight, CircleStop, ExternalLink, Trash2 } from 'lucide-react'
import { Modal } from './Generator'
import { type Picture, pngFile, byteSize } from './core'
import { problem } from './authoring'
import { UPSCALE_MODEL as model, bounds, type UpscaleProgress } from './upscale/protocol'
export function UpscaleDialog({
  picture,
  available,
  reason,
  release,
  onGpuError,
  onResult,
  close,
}: {
  picture: Picture
  available: boolean
  reason: string
  release: () => Promise<void>
  onGpuError: (error: unknown) => void
  onResult: (p: Picture) => void
  close: () => void
}) {
  const active = useRef<AbortController | null>(null)
  const [progress, setProgress] = useState<UpscaleProgress>()
  const [issue, setIssue] = useState('')
  const [removing, setRemoving] = useState(false)
  const [status, setStatus] = useState('')
  useEffect(() => () => active.current?.abort(), [])
  let limit = ''
  try {
    bounds(picture.width, picture.height, 2)
  } catch (e) {
    limit = problem(e)
  }
  async function start() {
    const controller = new AbortController()
    active.current = controller
    try {
      setStatus('')
      setIssue('')
      setProgress({ label: 'Preparing image' })
      const image = await pngFile(picture)
      if (controller.signal.aborted) return
      await release()
      const { runUpscale } = await import('./upscale')
      const result = await runUpscale({
        image,
        factor: 2,
        creativity: 4,
        signal: controller.signal,
        onProgress: setProgress,
      })
      controller.signal.throwIfAborted()
      onResult({
        prompt: picture.prompt,
        model: model.name,
        title: 'Upscaled 2×',
        alt: 'Upscaled ' + picture.title,
        width: result.width,
        height: result.height,
        src: URL.createObjectURL(result.image),
        id: crypto.randomUUID(),
        blob: result.image,
      })
      close()
    } catch (e) {
      if (!controller.signal.aborted) onGpuError(e)
      setIssue(controller.signal.aborted ? 'Stopped. Your original image is unchanged.' : problem(e))
    } finally {
      active.current = null
      setProgress(undefined)
    }
  }
  const cancel = () => {
    active.current?.abort()
    close()
  }
  return (
    <Modal title="Upscale image" close={cancel}>
      <div className="draft-cover">
        <img alt={picture.alt} src={picture.src} />
        <span>
          {picture.title}
          <small>
            {picture.width} × {picture.height} {!limit && ' → ' + picture.width * 2 + ' × ' + picture.height * 2}
          </small>
        </span>
      </div>
      <p>
        Double the resolution with a local WebGPU model. Fine details may change. The original stays available.
      </p>
      <div className="local-consent">
        <a
          href={'https://huggingface.co/' + model.id + '/tree/' + model.revision}
          target="_blank"
          rel="noreferrer"
        >
          {model.name}
          <ExternalLink />
        </a>
        <small>{model.license} · 2× · Creativity 4</small>
        <span>
          First use downloads about {byteSize(model.sizeBytes)} from Hugging Face. Running this tool releases the
          current generation model from GPU memory.
        </span>
      </div>
      {limit && <p role="alert">{limit} Choose Edit image in Playground to resize it first.</p>}
      {!available && !issue && <p role="alert">{reason || 'Checking WebGPU availability…'}</p>}
      {progress ? (
        <>
          <p role="status">{progress.label}</p>
          <button className="outline" onClick={() => active.current?.abort()}>
            <CircleStop />
            Stop upscaling
          </button>
        </>
      ) : removing ? (
        <>
          <p>Remove the cached upscaling model from this browser?</p>
          <div className="row controls">
            <button className="outline" onClick={() => setRemoving(false)}>
              Cancel
            </button>
            <button
              className="gold"
              onClick={() =>
                void import('./upscale')
                  .then((m) => m.clearUpscaleCache())
                  .then(
                    () => {
                      setStatus('Upscaling model removed.')
                      setRemoving(false)
                    },
                    (e) => setIssue(problem(e)),
                  )
              }
            >
              Remove model
            </button>
          </div>
        </>
      ) : (
        <div className="row controls upscale-buttons">
          <button
            className="icon"
            title="Remove cached upscaler"
            aria-label="Remove cached upscaler"
            onClick={() => setRemoving(true)}
          >
            <Trash2 />
          </button>
          <button className="gold" disabled={!available || !!limit || !model.enabled} onClick={() => void start()}>
            Upscale 2× <ArrowUpRight />
          </button>
        </div>
      )}
      {issue && (
        <p role="alert" className="error">
          {issue}
        </p>
      )}
      {status && <p role="status">{status}</p>}
    </Modal>
  )
}
