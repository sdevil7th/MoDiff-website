import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  ArrowRight,
  HardDrive,
  RefreshCw,
  MonitorCheck,
  ScanText,
  Scissors,
  ScanSearch,
  Check,
  CircleStop,
  Cpu,
  Download,
  ExternalLink,
  Fingerprint,
  Layers3,
  Mic,
  Sparkles,
  WandSparkles,
  LoaderCircle,
  Trash2,
} from 'lucide-react'
import { ASSIST_MODELS, runAssist, clearAssistCache, type AssistTask, type AssistProgress } from './assist'
import {
  formatStorage,
  readInventory,
  mediaKeys,
  isMediaKey,
  type Inventory,
  type ModelKey,
} from './model-storage'
import { MEDIA_MODELS } from './media/protocol'
import { INVITE } from './edition'
import './local-tools.css'
import { UPSCALE_MODEL } from './upscale/protocol'
import { MODEL } from './generation/protocol'
import { Modal } from './Generator'
import { pngFile, byteSize, downloadFile, type Picture } from './core'
import { problem } from './authoring'

const info = {
  caption: {
    title: 'Describe image',
    detail: 'Turn the selected image into an editable prompt.',
    icon: Fingerprint,
  },
  depth: {
    title: 'Predict depth',
    detail: 'Preview relative depth. Dark areas are near and light areas are far.',
    icon: Layers3,
  },
  suggest: {
    title: 'Improve prompt',
    detail: 'Draft an alternative to your prompt and review the changes.',
    icon: WandSparkles,
  },
  transcribe: {
    title: 'Transcribe audio',
    detail: 'Use a local audio clip up to 30 seconds and 10 MB.',
    icon: Mic,
  },
  segment: {
    title: 'Remove background',
    detail: 'Isolate the foreground as a transparent cutout or mask. Works best on people.',
    icon: Scissors,
  },
  detect: {
    title: 'Detect objects',
    detail: 'Locate common objects and review their labels before using them in a prompt.',
    icon: ScanSearch,
  },
  ocr: {
    title: 'Read text',
    detail: 'Crop closely around a single line of English handwriting before reading the image.',
    icon: ScanText,
  },
}
const tasks = Object.keys(info) as AssistTask[]
const modelUrl = (m: { id: string; revision: string }) => 'https://huggingface.co/' + m.id + '/tree/' + m.revision
type OpenTask = (task: AssistTask | 'upscale') => void
export function Tools({ open, disabled }: { open: OpenTask; disabled: boolean }) {
  return (
    <div className="quick-tools" aria-label="Local tools">
      {tasks.map((t) => {
        const Icon = info[t].icon
        return (
          <button disabled={disabled} key={t} onClick={() => open(t)}>
            <Icon />
            {info[t].title}
          </button>
        )
      })}
      {UPSCALE_MODEL.enabled && (
        <button disabled={disabled} onClick={() => open('upscale')}>
          <Sparkles />
          Upscale image <small>2×</small>
        </button>
      )}
    </div>
  )
}

const models = { ...ASSIST_MODELS, generate: MODEL, upscale: UPSCALE_MODEL, ...MEDIA_MODELS }

type ModelsProps = {
  open: OpenTask
  device: string
  checkDevice: () => void
  checked: boolean
  resident: boolean
  removeGeneration: () => Promise<boolean>
  cacheMessage: string
  generate: () => void
  reason: string
  disabled: boolean
  active: boolean
}

export function Models({
  open,
  device,
  generate,
  reason,
  disabled,
  active,
  checkDevice,
  checked,
  resident,
  removeGeneration,
  cacheMessage,
}: ModelsProps) {
  const [storage, setStorage] = useState<Inventory>()
  const [reading, setReading] = useState(false)
  const [revision, setRevision] = useState(0)
  const [removing, setRemoving] = useState<ModelKey>()
  const [pending, setPending] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  useEffect(() => {
    if (active || disabled) return
    let live = true
    setReading(true)
    void readInventory()
      .then((data) => {
        if (live) setStorage(data)
      })
      .catch(() => {
        if (live) setMessage('Cannot read browser storage. Check site permissions.')
      })
      .finally(() => {
        if (live) setReading(false)
      })
    return () => {
      live = false
    }
  }, [revision, active, disabled])
  const refresh = () => setRevision((n) => n + 1)
  const cpu = typeof WebAssembly === 'object' && typeof Worker === 'function'
  const gpu = device === 'ready'
  const estimate = storage?.estimate
  const used = estimate?.usage
  const budget = estimate?.quota
  const status =
    device === 'checking'
      ? 'Checking GPU…'
      : gpu
        ? checked
          ? 'GPU check passed'
          : 'WebGPU available'
        : 'WebGPU unavailable'
  const checkInfo = resident
    ? 'Free GPU in Playground before running a device check.'
    : reason ||
      (checked
        ? 'A small calculation completed. Larger runs still depend on available memory.'
        : 'Test a small calculation without downloading any models.')

  async function remove(key: ModelKey) {
    setPending(true)
    setMessage('')
    setError('')
    try {
      if (key === 'generate') {
        if (!(await removeGeneration())) {
          setError('Could not clear the generation model.')
          return
        }
      } else if (key === 'upscale') {
        const { clearUpscaleCache } = await import('./upscale')
        await clearUpscaleCache()
      } else if (isMediaKey(key)) {
        await (await import('./media')).clearMediaCache(key)
      } else await clearAssistCache(key)
      setRemoving(undefined)
      setMessage((models[key]?.name || 'Model') + ' removed from this browser.')
      refresh()
    } catch (e) {
      setError(problem(e))
    } finally {
      setPending(false)
    }
  }
  function cancel() {
    if (!pending) setRemoving(undefined)
  }
  function modelDetails(key: ModelKey, action: ReactNode) {
    const m = models[key]
    if (!m) return null
    const saved = storage?.models[key]
    return (
      <>
        <a target="_blank" rel="noreferrer" href={modelUrl(m)}>
          {m.name} <ExternalLink />
        </a>
        <small>
          {key === 'generate' || key === 'upscale' || isMediaKey(key) ? 'Diffusers.js' : 'Transformers.js'} ·{' '}
          {byteSize(m.sizeBytes)} · {m.license}
        </small>
        <div className="local-storage">
          <span>{saved?.status ?? (reading ? 'Reading storage…' : 'Storage unavailable')}</span>
          {saved?.detail && <small>{saved.detail}</small>}
        </div>
        <div className="model-cta">
          {action}
          {saved?.removable && (
            <button
              className="icon"
              disabled={disabled || pending || reading}
              title={'Remove ' + m.name}
              aria-label={'Remove ' + m.name}
              onClick={() => {
                setError('')
                setRemoving(key)
              }}
            >
              <Trash2 />
            </button>
          )}
        </div>
      </>
    )
  }
  return (
    <main className="paper model-page">
      <h1>Models</h1>
      <p>Choose a local tool and review its download before starting. Full workflows run in desktop MoDiff.</p>
      <section className="local-checks" aria-label="Device and storage">
        <div>
          <div role="status">
            <b>
              <MonitorCheck />
              {status}
            </b>
            <small>{checkInfo}</small>
          </div>
          <button
            className="outline compact"
            onClick={checkDevice}
            disabled={disabled || resident || device === 'checking'}
          >
            Check device
          </button>
        </div>
        <div>
          <div>
            <b>
              <HardDrive />
              Browser storage
            </b>
            <small>
              {used === undefined ? 'Site usage unavailable' : formatStorage(used) + ' used'}
              {budget !== undefined ? ' · ' + formatStorage(budget) + ' estimated quota' : ''}
            </small>
            {used !== undefined && !!budget && (
              <meter
                min={0}
                value={Math.min(used, budget)}
                max={budget}
                aria-label="Estimated storage used on this site"
              />
            )}
          </div>
          <button
            className="outline compact"
            disabled={disabled || reading}
            onClick={refresh}
            aria-label="Refresh storage"
            title="Refresh storage"
          >
            <RefreshCw className={reading ? 'spin' : ''} />
            Refresh
          </button>
        </div>
      </section>
      {message && (
        <p className="cache-note" role="status">
          {message}
        </p>
      )}
      <section className="model-list" aria-label="Available tools">
        <article className="model-card primary-model">
          <div className="model-top">
            <Sparkles />
            <span>{gpu ? 'WebGPU' : 'WebGPU required'}</span>
          </div>
          <h2>Generate image</h2>
          <p>Turn a prompt into a square image in four steps. Choose 512, 768 or 1024 pixels per side.</p>
          {modelDetails(
            'generate',
            <button className="gold" onClick={generate}>
              Open Playground <ArrowRight />
            </button>,
          )}
        </article>
        {UPSCALE_MODEL.enabled && (
          <article className="model-card">
            <div className="model-top">
              <Sparkles />
              {gpu ? 'WebGPU' : 'WebGPU required'}
            </div>
            <h2>Upscale image</h2>
            <p>Double an image’s dimensions. Start with an image from 64 to 1024 pixels per side.</p>
            {modelDetails(
              'upscale',
              <button className="outline" disabled={disabled} onClick={() => open('upscale')}>
                Open upscaler <ArrowRight />
              </button>,
            )}
          </article>
        )}
        {tasks.map((t) => {
          const Icon = info[t].icon
          return (
            <article className="model-card" key={t}>
              <div className="model-top">
                <Icon />
                <span>{cpu ? 'CPU' : 'CPU runtime unavailable'}</span>
              </div>
              <h2>{info[t].title}</h2>
              <p>{info[t].detail}</p>
              {modelDetails(
                t,
                <button className="outline" disabled={disabled || !cpu} onClick={() => open(t)}>
                  Open tool <ArrowRight />
                </button>,
              )}
            </article>
          )
        })}
        {mediaKeys.map((key) => (
          <article className="model-card" key={key}>
            <div className="model-top">
              <Sparkles />
              {gpu ? 'Experimental · WebGPU' : 'WebGPU required'}
            </div>
            <h2>{key === 'wan' ? 'Text to video' : INVITE || key === 'ace' ? 'Text to music' : 'Image editing'}</h2>
            <p>
              {key === 'wan'
                ? 'Make a short MP4 from a prompt in Studio.'
                : INVITE || key === 'ace'
                  ? 'Use Text to audio in Studio for a short stereo music sample.'
                  : 'Edit one image or combine two references. Private research evaluation only.'}
            </p>
            {modelDetails(
              key,
              <a className="outline" data-page="studio" href="/app/">
                Open Studio <ArrowRight />
              </a>,
            )}
          </article>
        ))}
        <article className="model-card desktop-options">
          <div className="model-top">
            <Cpu />
            <span>Desktop required</span>
          </div>
          <h2>Complete workflows</h2>
          <p>
            Run connected nodes with model settings, adapters, custom workflows and resource controls in desktop
            MoDiff.
          </p>
          <a className="outline" data-page="install" href="/get-started/">
            Installation guide <ArrowRight />
          </a>
        </article>
      </section>
      <p className="cache-note">
        This browser’s estimate includes site data such as Library images. CPU tools share about 15 MB of
        WebAssembly. GPU tools fetch selected weight ranges. Even cached models may need additional files or
        kernels.
      </p>
      {removing && (
        <Modal title="Remove local model?" close={cancel}>
          <p>
            {models[removing]?.name} will need to download again. Your images and workflows will stay on this
            device.
            {removing === 'generate' && resident && ' This also frees the loaded model from GPU memory.'}
          </p>
          {error && (
            <p role="alert" className="error">
              {removing === 'generate' && cacheMessage ? cacheMessage : error}
            </p>
          )}
          <div className="row controls">
            <button className="outline" disabled={pending} onClick={cancel}>
              Cancel
            </button>
            <button className="gold" disabled={pending} onClick={() => void remove(removing)}>
              {pending ? 'Removing…' : 'Remove model'}
            </button>
          </div>
        </Modal>
      )}
    </main>
  )
}

export function ToolDialog({
  task,
  picture,
  prompt,
  onPrompt,
  onImage,
  close,
}: {
  task: AssistTask
  picture: Picture
  prompt: string
  onPrompt: (text: string) => void
  onImage: (p: Picture) => void
  close: () => void
}) {
  const model = ASSIST_MODELS[task],
    desc = info[task]
  const [text, setText] = useState(task === 'suggest' ? prompt : '')
  const [audio, setAudio] = useState<File>()
  const [result, setResult] = useState<string>()
  const [previews, setPreviews] = useState<(Picture & { file: string })[]>([])
  const [index, setIndex] = useState(0)
  const photo = previews[index]
  const [progress, setProgress] = useState<AssistProgress>()
  const [error, setError] = useState('')
  const active = useRef<AbortController | null>(null)
  const isImage = task !== 'suggest' && task !== 'transcribe'
  useEffect(
    () => () => {
      active.current?.abort()
    },
    [],
  )
  useEffect(
    () => () => {
      for (const item of previews) URL.revokeObjectURL(item.src)
    },
    [previews],
  )
  async function run() {
    if (active.current) return
    const run = new AbortController()
    active.current = run
    setProgress({ label: 'Preparing local tool' })
    setError('')
    try {
      const image = isImage ? await pngFile(picture) : undefined
      const out = await runAssist({ task, audio, text, image, signal: run.signal, onProgress: setProgress })
      run.signal.throwIfAborted()
      if (out.image) {
        const bitmap = await createImageBitmap(out.image)
        const { width, height } = bitmap
        bitmap.close()
        run.signal.throwIfAborted()
        const preview = (title: string, file: string, blob: Blob) => ({
          title,
          file,
          prompt: picture.prompt,
          model: model.name,
          alt: title + ' for ' + picture.title,
          blob,
          src: URL.createObjectURL(blob),
          id: crypto.randomUUID(),
          width,
          height,
        })
        if (task === 'segment') {
          if (!out.mask) throw Error('No mask was returned. Try another image.')
          setPreviews([preview('Cutout', 'Cutout', out.image), preview('Foreground mask', 'Mask', out.mask)])
        } else if (task === 'detect') {
          setPreviews([preview('Detected objects', 'Boxes', out.image)])
          if (out.text?.trim()) setResult(out.text)
        } else setPreviews([preview('Depth preview', 'Depth', out.image)])
      } else if (out.text?.trim()) setResult(out.text)
      else
        throw Error(
          task === 'detect'
            ? 'No objects detected. Try another image.'
            : 'No text was returned. Try another input.',
        )
    } catch (e) {
      setError(run.signal.aborted ? 'Stopped. Your image and prompt are unchanged.' : problem(e))
    } finally {
      active.current = null
      setProgress(undefined)
    }
  }
  const done = result !== undefined || !!photo
  return (
    <Modal
      title={desc.title}
      close={() => {
        active.current?.abort()
        close()
      }}
    >
      {!done && <p>{desc.detail}</p>}
      {isImage && !photo && (
        <div className="draft-cover">
          <img src={picture.src} alt={picture.alt} />
          <span>
            {picture.title}
            <small>
              {picture.width} × {picture.height}
            </small>
          </span>
        </div>
      )}
      {!done && (
        <>
          {task === 'transcribe' && (
            <input
              className="audio-file"
              aria-label="Audio clip"
              type="file"
              accept="audio/*"
              disabled={!!progress}
              onChange={(e) => setAudio(e.target.files?.[0])}
            />
          )}
          {(task === 'caption' || task === 'suggest') && (
            <label className="option-label">
              {task === 'caption' ? 'Instructions (optional)' : 'Original prompt'}
              <textarea
                placeholder={task === 'caption' ? 'Describe the scene in detail' : 'Enter your prompt'}
                rows={3}
                value={text}
                maxLength={1200}
                disabled={!!progress}
                onChange={(e) => setText(e.target.value)}
              />
            </label>
          )}
          <div className="local-consent">
            <a target="_blank" rel="noreferrer" href={modelUrl(model)}>
              {model.name}
              <ExternalLink />
            </a>
            <small>
              {model.license} · CPU · {byteSize(model.sizeBytes)} model
            </small>
            <span>
              First use fetches model files from Hugging Face and about 15 MB of shared runtime files. Your input
              stays on this device.
            </span>
          </div>
          {progress ? (
            <>
              <p role="status">
                <LoaderCircle className="spin" />
                {progress.label}
              </p>
              {progress.fraction !== undefined && (
                <progress
                  className="assist-download"
                  max={1}
                  value={progress.fraction}
                  aria-label="Download progress"
                />
              )}
              <button className="outline" onClick={() => active.current?.abort()}>
                <CircleStop /> Stop tool
              </button>
            </>
          ) : (
            <button
              className="gold"
              disabled={task === 'transcribe' ? !audio : task === 'suggest' ? !text.trim() : false}
              onClick={() => void run()}
            >
              Run on device <ArrowRight />
            </button>
          )}
        </>
      )}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {photo && (
        <>
          {previews.length > 1 && (
            <div className="variant-switch" role="group" aria-label="Segmentation result">
              {previews.map((item, i) => (
                <button key={item.id} aria-pressed={i === index} onClick={() => setIndex(i)}>
                  {item.file}
                </button>
              ))}
            </div>
          )}
          <img
            className={'map-result' + (photo.file === 'Cutout' ? ' cutout-preview' : '')}
            alt={photo.alt}
            src={photo.src}
          />
          {task === 'depth' && (
            <p>Relative depth preview only. This PNG does not contain metric measurements or control Bonsai.</p>
          )}
          {task === 'segment' && (
            <p>
              {index === 0
                ? 'The grid shows transparency. Check fine edges before saving.'
                : 'Lighter areas mark the foreground. Gray areas are partially transparent in the cutout.'}
            </p>
          )}
          {task === 'detect' && result === undefined && <p role="status">No objects detected.</p>}
          <div className="row controls">
            <button
              className="outline"
              onClick={() => downloadFile(photo.blob!, photo.file.toLowerCase() + '.png')}
            >
              <Download />
              {photo.file} PNG
            </button>
            <button
              className="gold"
              onClick={() => {
                onImage({ ...photo, src: URL.createObjectURL(photo.blob!) })
                close()
              }}
            >
              Use image
            </button>
          </div>
        </>
      )}
      {result !== undefined && (
        <>
          <label className="option-label review-label">
            {task === 'detect' ? 'Object labels' : task === 'ocr' ? 'Recognized text' : 'Review suggestion'}
            <textarea
              rows={task === 'detect' ? 2 : 5}
              aria-label="Review suggestion"
              value={result}
              onChange={(e) => setResult(e.target.value)}
            />
          </label>
          <p>
            {result.length > 1200
              ? 'Shorten this text to 1,200 characters to apply it.'
              : 'Review the text before replacing the browser prompt. The workflow stays unchanged.'}
          </p>
          <div className="row controls">
            <button className="outline" onClick={close}>
              Cancel
            </button>
            <button
              className="gold"
              disabled={!result.trim() || result.length > 1200}
              onClick={() => {
                onPrompt(result)
                close()
              }}
            >
              <Check />
              Apply to prompt
            </button>
          </div>
        </>
      )}
    </Modal>
  )
}
