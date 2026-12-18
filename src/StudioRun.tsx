import { useEffect, useEffectEvent, useRef, useState, type RefObject } from 'react'
import { Modal } from './Generator'
import type { GeneratorState } from './useGenerator'
import { ASSIST_MODELS, runAssist } from './assist'
import { MODEL, isOutputSize } from './generation/protocol'
import { formatStorage, readInventory } from './model-storage'
import { mediaModel, mediaKey, type MediaKey } from './media/protocol'
import { isBrowserTask, isMediaJob } from './browserRunContract'
import { INVITE } from './edition'
import { isEdit, sameInputs, MediaReview, MediaResult, researchHost, mediaInput } from './MediaReview'
import type { BrowserInventory, WebRunner, WebRun } from './browserRunContract'
import { byteSize, downloadFile, seedValue, studioEvent, type Picture } from './core'

type Props = {
  frame: RefObject<HTMLIFrameElement | null>
  active: boolean
  busy: boolean
  gen: GeneratorState
  onResult: (picture: Picture) => void
}
const depth = ASSIST_MODELS.depth
const caption = ASSIST_MODELS.caption
function validate(job: WebRun) {
  if (!isBrowserTask(job.task)) throw Error('This workflow requires desktop MoDiff.')
  if (isMediaJob(job)) {
    mediaInput(job)
    return
  }
  if (job.task === 'text_to_image') {
    if (!job.prompt.trim() || job.prompt.length > 4096)
      throw Error('Enter a prompt between 1 and 4096 characters in Encode Prompt.')
    if (
      !isOutputSize(job.width) ||
      job.width !== job.height ||
      job.steps !== MODEL.steps ||
      seedValue(String(job.seed)) !== job.seed
    )
      throw Error('Review the output size and seed. Select the browser model again to restore 4 steps.')
  } else if (
    (job.task !== 'depth_estimation' && job.task !== 'image_to_text') ||
    !job.image ||
    job.image.type !== 'image/png' ||
    !job.image.size ||
    job.image.size > 16777216
  ) {
    throw Error('Choose a PNG in Media Input first. Reopen the file if you reloaded Studio.')
  }
  if (job.task === 'image_to_text') {
    if (!job.prompt.trim() || job.prompt.length > 1200)
      throw Error('Enter a caption prompt up to 1,200 characters.')
    if (!Number.isInteger(job.maxNewTokens) || job.maxNewTokens < 1 || job.maxNewTokens > 256)
      throw Error('Use a whole number between 1 and 256 for Max new tokens.')
  }
}
const message = (e: unknown) =>
  e && typeof e === 'object' && 'message' in e && typeof e.message === 'string'
    ? e.message
    : 'Could not read this workflow. Reopen Studio and try again.'

export function StudioRun({ frame, active, gen, busy, onResult }: Props) {
  const [models, setModels] = useState<BrowserInventory>()
  const [job, setJob] = useState<WebRun>()
  const [error, setError] = useState('')
  const [progress, setProgress] = useState('')
  const [result, setResult] = useState<Picture>()
  const [media, setMedia] = useState<Blob>()
  const [approved, setApproved] = useState(false)
  const [fastPreview, setFastPreview] = useState(false)
  const [answer, setAnswer] = useState('')
  const [detached, setDetached] = useState(false)
  const [running, setRunning] = useState(false)
  const request = useRef(0)
  const controller = useRef<AbortController | null>(null)
  function runner() {
    return (frame.current?.contentWindow as (Window & { modiffBrowserRun?: WebRunner }) | null)?.modiffBrowserRun
  }
  async function inventory() {
    const ticket = ++request.current
    const bridge = runner()
    if (!bridge) return
    const stored = (await readInventory()).models
    if (ticket !== request.current || runner() !== bridge) return
    const option = (key: 'depth' | 'generate' | 'caption' | MediaKey) => {
      const cpu = key === 'caption' || key === 'depth'
      const model = key === 'generate' ? MODEL : cpu ? ASSIST_MODELS[key] : mediaModel(key)
      const entry = stored[key]
      return {
        name: model.name,
        repo: model.id,
        bytes: byteSize(model.sizeBytes),
        savedBytes: entry?.savedBytes,
        cached: !!entry?.cached,
        status: entry?.cached ? 'Downloaded' : entry?.status || 'Storage unavailable',
        runtime: cpu ? 'CPU' : 'WebGPU',
        blocked:
          !INVITE && key === 'qwen' && !researchHost()
            ? 'Private research evaluation only.'
            : cpu
              ? typeof WebAssembly === 'undefined' || typeof Worker === 'undefined'
                ? 'WebAssembly unavailable.'
                : undefined
              : gen.device === 'ready'
                ? undefined
                : gen.reason || 'Checking WebGPU…',
      }
    }
    const next = {
      text_to_image: option('generate'),
      depth_estimation: option('depth'),
      image_to_text: option('caption'),
      text_to_video: option('wan'),
      text_to_audio: option('ace'),
      ...(!INVITE && { edit_image: option('qwen'), multi_image_reference_edit: option('qwen') }),
    }
    bridge.sync(next)
    setModels(next)
  }
  function stop() {
    if (!controller.current) return
    controller.current.abort()
    if (job?.task === 'text_to_image') gen.abort()
  }
  function close() {
    if (controller.current) {
      stop()
      return
    }
    setError('')
    setProgress('')
    setJob(undefined)
    setFastPreview(false)
    setResult(undefined)
    setApproved(false)
    setMedia(undefined)
    setAnswer('')
    setDetached(false)
  }
  const listen = useEffectEvent((event?: MessageEvent) => {
    const type = event ? studioEvent(event, location.origin, frame.current?.contentWindow) : 'modiff:inventory'
    if (type === 'modiff:inventory') {
      void inventory()
      return
    }
    if (type === 'modiff:stop') {
      stop()
      return
    }
    if (type !== 'modiff:review' || job || controller.current || document.querySelector('dialog[open]')) return
    try {
      if (busy) throw Error('Wait for the current task to finish.')
      const next = runner()?.review()
      if (!next) throw Error('Wait for Studio to finish loading.')
      validate(next)
      setError('')
      setApproved(false)
      setFastPreview(false)
      setJob(next)
      void inventory()
    } catch (e) {
      setError(message(e))
    }
  })
  useEffect(() => {
    if (!active) return
    listen()
    const receive = (event: MessageEvent) => listen(event)
    window.addEventListener('message', receive)
    return () => {
      window.removeEventListener('message', receive)
      // Invalidate in-flight storage reads after leaving Studio.
      // eslint-disable-next-line react-hooks/exhaustive-deps
      request.current++
    }
    // React Effect Event reads the latest job and browser state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, gen.device, gen.reason, frame])
  const status = running ? (job?.task === 'text_to_image' && gen.progress?.label) || progress || 'Preparing…' : ''
  useEffect(() => {
    const bridge = runner()
    bridge?.progress(status)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, frame])
  async function confirm() {
    const bridge = runner()
    const selected = job && models?.[job.task]
    if (!job || busy || !bridge || !active || controller.current || !selected || selected.blocked) return
    if (isEdit(job.task) && !approved) return
    const run = new AbortController()
    controller.current = run
    setError('')
    setRunning(true)
    setProgress('Preparing…')
    function deliver(p: Picture) {
      if (run.signal.aborted || !p.blob) return
      let attached = false
      try {
        attached = runner() === bridge && !!bridge?.display(job!.token, p.blob)
      } catch {
        /* Draft closed during the run. */
      }
      setDetached(!attached)
      setResult(p)
      onResult(p)
    }
    try {
      const current = bridge.review()
      if (
        current.token !== job.token ||
        current.tabId !== job.tabId ||
        current.task !== job.task ||
        !sameInputs(job, current)
      )
        throw Error('The workflow changed. Close this review and click Run again.')
      validate(current)
      if (isMediaJob(current)) {
        const input = mediaInput(current)
        if (fastPreview && current.task === 'text_to_video') input.fastPreview = true
        if (gen.resident) await gen.free()
        run.signal.throwIfAborted()
        const { runMedia } = await import('./media')
        const file = await runMedia({ ...input, signal: run.signal, onProgress: (p) => setProgress(p.label) })
        run.signal.throwIfAborted()
        let attached = false
        try {
          attached = runner() === bridge && bridge.displayMedia(job.token, file)
        } catch {
          // A changed draft must never receive another job's media.
        }
        setDetached(!attached)
        setMedia(file)
      } else if (current.task === 'text_to_image') {
        await gen.runStudio({ prompt: current.prompt.trim(), size: current.width, seed: current.seed }, deliver)
      } else {
        // A File created in the editor belongs to another JS realm.
        const image = new Blob([current.image!], { type: 'image/png' })
        const out = await runAssist({
          ...(current.task === 'image_to_text'
            ? { task: 'caption' as const, text: current.prompt.trim(), maxNewTokens: current.maxNewTokens }
            : { task: 'depth' as const }),
          image,
          signal: run.signal,
          onProgress: (p) => setProgress(p.label),
        })
        run.signal.throwIfAborted()
        if (current.task === 'image_to_text') {
          if (out.task !== 'caption' || !out.text?.trim()) throw Error('No caption was returned.')
          let attached = false
          try {
            attached = runner() === bridge && bridge.displayText(job.token, out.text)
          } catch {
            // The reviewed tab may have closed. Keep the text available here.
          }
          setDetached(!attached)
          setAnswer(out.text)
          return
        }
        if (!out.image?.size || out.image.type !== 'image/png') throw Error('No depth map was returned.')
        const bitmap = await createImageBitmap(out.image)
        const { width, height } = bitmap
        bitmap.close()
        run.signal.throwIfAborted()
        deliver({
          title: 'Depth map',
          alt: 'Depth map',
          model: depth.name,
          prompt: '',
          id: crypto.randomUUID(),
          src: URL.createObjectURL(out.image),
          blob: out.image,
          width,
          height,
        })
      }
    } catch (e) {
      if (!run.signal.aborted && isMediaJob(job)) gen.gpuError(e)
      setError(run.signal.aborted ? 'Stopped. Your workflow is unchanged.' : message(e))
    } finally {
      controller.current = null
      setRunning(false)
      void inventory()
    }
  }
  if (!job && !error) return null
  const model =
    job && isMediaJob(job)
      ? mediaModel(mediaKey(job.task))
      : job?.task === 'depth_estimation'
        ? depth
        : job?.task === 'image_to_text'
          ? caption
          : MODEL
  const info = job ? models?.[job.task] : undefined
  const partial = info?.status === 'Partial download'
  const problem =
    error ||
    (!running && !result && (info?.blocked || (progress && job?.task === 'text_to_image' ? gen.error : '')))
  return (
    <Modal title="Run in browser" close={close}>
      {job && (
        <p>
          <b>{model.name}</b> · {info?.runtime} · {model.license}
        </p>
      )}
      {media && job && isMediaJob(job) ? (
        <MediaResult job={job} file={media} close={close} detached={detached} fastPreview={fastPreview} />
      ) : answer ? (
        <>
          <div
            data-testid="caption-result"
            style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxHeight: '36vh', overflowY: 'auto' }}
          >
            {answer}
          </div>
          <p>
            {detached
              ? 'Draft changed. Download this answer before closing.'
              : 'The answer is on the canvas. Download it before reloading.'}
          </p>
          <div className="row controls">
            <button
              className="outline"
              onClick={() =>
                downloadFile(new Blob([answer], { type: 'text/plain;charset=utf-8' }), 'modiff-caption.txt')
              }
            >
              Download TXT
            </button>
            <button className="gold" onClick={close}>
              Done
            </button>
          </div>
        </>
      ) : result ? (
        <>
          <img
            style={{ maxHeight: '45vh', width: '100%', objectFit: 'contain' }}
            src={result.src}
            alt="Browser result"
          />
          <p>
            {result.width} × {result.height} PNG ·{' '}
            {detached ? 'Draft changed. This result is in your recent images.' : 'Ready in Preview.'}
          </p>
          <div className="row controls">
            <button className="outline" onClick={() => downloadFile(result.blob!, 'modiff-result.png')}>
              Download PNG
            </button>
            <button className="gold" onClick={close}>
              Done
            </button>
          </div>
        </>
      ) : (
        <>
          {job &&
            (isMediaJob(job) ? (
              <MediaReview job={job} approved={approved} onApproval={setApproved} />
            ) : job.task === 'text_to_image' ? (
              <>
                <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxHeight: 150, overflowY: 'auto' }}>
                  {job.prompt}
                </p>
                <p>
                  {job.width} × {job.height} · Seed {job.seed} · {job.steps} steps
                </p>
              </>
            ) : job.task === 'image_to_text' ? (
              <>
                <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxHeight: 150, overflowY: 'auto' }}>
                  {job.prompt}
                </p>
                <p>PNG from Media Input · Up to {job.maxNewTokens} new tokens</p>
              </>
            ) : (
              <p>Relative depth from Media Input · Match input size</p>
            ))}
          {job?.task === 'text_to_video' && (
            <label className="video-preview-option">
              <input
                type="checkbox"
                aria-label="Fast video preview"
                checked={fastPreview}
                disabled={running}
                onChange={(event) => setFastPreview(event.target.checked)}
              />
              <span>
                <b>Fast video preview</b>
                <small>Reuse similar steps for this run. Motion and detail may change. The download size stays the same.</small>
              </span>
            </label>
          )}
          {job && !running && (
            <p>
              {info?.cached
                ? 'Downloaded in this browser. Missing files may be fetched again.'
                : partial
                  ? 'Partial download. ' +
                    (info.savedBytes ? formatStorage(info.savedBytes) + ' saved in this browser. ' : '') +
                    'Resume to reuse saved data and download missing parts. The full model is about ' +
                    byteSize(model.sizeBytes) +
                    '.'
                  : info?.status === 'Storage unavailable'
                    ? 'Browser storage is unavailable. Downloads may need to start over. Allow storage for this site and retry.'
                    : 'First download about ' + byteSize(model.sizeBytes) + '.'}{' '}
              Model files {info?.runtime === 'WebGPU' ? 'and GPU kernels ' : ''}come from Hugging Face. Your inputs
              and output stay on this device.
            </p>
          )}
          {problem && <p role="alert">{problem}</p>}
          {running ? (
            <div className="row controls">
              <span role="status">{status}</span>
              <button className="outline" onClick={stop}>
                Stop
              </button>
            </div>
          ) : (
            <div className="row controls">
              <button className="outline" onClick={close}>
                {job ? 'Cancel' : 'Back to Studio'}
              </button>
              {job && (
                <button
                  className="gold"
                  disabled={busy || !active || !info || !!info.blocked || (isEdit(job.task) && !approved)}
                  onClick={() => void confirm()}
                >
                  {partial ? 'Resume and run' : 'Run on device'}
                </button>
              )}
            </div>
          )}
        </>
      )}
    </Modal>
  )
}
