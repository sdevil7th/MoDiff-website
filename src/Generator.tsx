import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import {
  Box,
  Check,
  ChevronDown,
  Cpu,
  Dices,
  Download,
  ExternalLink,
  Feather,
  LoaderCircle,
  LockKeyhole,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  Square,
  X,
  Zap,
} from 'lucide-react'
import { randomSeed, byteSize, paths } from './core'
import type { GeneratorState } from './useGenerator'
import { PRESETS } from './generation/protocol'
import './generation/presets.css'

export function Modal({
  title,
  close,
  children,
  wide = false,
}: {
  title: string
  close: () => void
  children: ReactNode
  wide?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const box = ref.current!
    const opener = document.activeElement
    box.showModal()
    box.querySelector<HTMLTextAreaElement>('textarea[readonly]')?.select()
    return () => {
      box.close()
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true })
    }
  }, [])
  return (
    <dialog
      ref={ref}
      className={wide ? 'large' : ''}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onClick={(e) => {
        if (e.target === ref.current) close()
      }}
    >
      <div className="inside">
        <div className="row heading">
          <h2>{title}</h2>
          <button className="icon" aria-label="Close" onClick={close}>
            <X />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  )
}

function StorageNote({ size }: { size: number }) {
  const [available, setAvailable] = useState<number>()
  useEffect(() => {
    // Quota is an estimate. A returning user may already have most of the model.
    void navigator.storage
      ?.estimate?.()
      .then(({ quota, usage }) => {
        if (quota !== undefined && usage !== undefined) setAvailable(Math.max(0, quota - usage))
      })
      .catch(() => {})
  }, [])
  if (available === undefined || available >= size) return null
  return (
    <p role="status">
      About {byteSize(available)} of browser storage remains. If this is your first run, free up space or try an
      example. The model may be too large to cache.
    </p>
  )
}

export function Consent({ gen }: { gen: GeneratorState }) {
  const model = gen.model
  if (!model || !gen.job) return null
  return (
    <Modal title="Run on this device?" close={gen.decline}>
      <p>
        MoDiff will fetch model files and GPU kernels from Hugging Face. The first run can take several minutes.
        Later runs can reuse cached files.
      </p>
      <dl className="info">
        <div>
          <dt>Model</dt>
          <dd>
            <a
              href={'https://huggingface.co/' + model.id + '/tree/' + model.revision}
              rel="noreferrer"
              target="_blank"
            >
              {model.name} <ExternalLink />
            </a>
          </dd>
        </div>
        <div>
          <dt>Estimated download</dt>
          <dd>About {byteSize(model.sizeBytes)}</dd>
        </div>
        <div>
          <dt>License</dt>
          <dd>{model.license}</dd>
        </div>
        <div>
          <dt>Output</dt>
          <dd>
            {gen.job.size} × {gen.job.size} PNG
          </dd>
        </div>
      </dl>
      <StorageNote size={model.sizeBytes} />
      <p className="privacy">
        <LockKeyhole />
        Your prompt and result stay on this device. Browser storage is separate from your desktop models.
      </p>
      <div className="row controls">
        <button className="outline" onClick={gen.decline}>
          Cancel
        </button>
        <button className="gold" onClick={gen.confirm}>
          <Download /> Load &amp; generate
        </button>
      </div>
    </Modal>
  )
}

export function Generator({ gen }: { gen: GeneratorState }) {
  const [clear, setClear] = useState(false)
  const { model, progress, device } = gen
  const active = !!progress
  const disabled = active || gen.loading
  return (
    <div className="generator">
      <div className="row generator-head">
        <h2>
          <SlidersHorizontal /> Image settings
        </h2>
        <span className={'gpu ' + device} title={gen.reason || 'Local GPU generation'}>
          <i />
          {device === 'checking' ? 'Checking' : device === 'ready' ? 'WebGPU' : 'Preview only'}
        </span>
      </div>
      <div className="field">
        <span className="field-label">Model</span>
        <details className="model">
          <summary>
            <span className="box">
              <Box />
            </span>
            <span>
              {model?.name || 'Bonsai Image 2-bit'}
              <small>Text to image · Diffusers.js</small>
            </span>
            <ChevronDown />
          </summary>
          <div className="about-model">
            <p>
              Choose Fast for a 512 × 512 draft or Quality for 1024 × 1024. All sizes use four steps and the same
              model download.
            </p>
            {model && (
              <a href={'https://huggingface.co/' + model.id} target="_blank" rel="noreferrer">
                Model card <ExternalLink />
              </a>
            )}
            <p>
              Created using Bonsai Image by Prism ML. The browser may cache model files separately from your
              desktop app.
            </p>
            <button disabled={disabled || !model} onClick={() => setClear(true)}>
              Remove cached model
            </button>
            <p role="status">{gen.cacheMessage}</p>
          </div>
        </details>
      </div>
      <div className="field">
        <div className="row">
          <label className="field-label" htmlFor="prompt">
            Prompt
          </label>
          <button
            className="mini"
            disabled={disabled}
            onClick={() => {
              gen.setPrompt(gen.prompt ? '' : gen.suggestion)
              document.getElementById('prompt')?.focus()
            }}
          >
            {gen.prompt ? 'Clear' : 'Restore prompt'}
          </button>
        </div>
        <div className="prompt-box">
          <textarea
            id="prompt"
            value={gen.prompt}
            maxLength={1200}
            rows={5}
            placeholder="Describe an image…"
            disabled={disabled}
            onChange={(e) => gen.setPrompt(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                e.preventDefault()
                gen.submit()
              }
            }}
          />
          <div className="row">
            <span>
              <Feather /> Positive prompt
            </span>
            <span>{gen.prompt.length} / 1200</span>
          </div>
        </div>
      </div>
      <div className="settings">
        <div className="field">
          <label className="field-label" htmlFor="seed">
            Seed
          </label>
          <div className="seed">
            <input
              type="text"
              inputMode="numeric"
              autoComplete="off"
              maxLength={10}
              id="seed"
              value={gen.seed}
              disabled={disabled}
              onChange={(e) => gen.setSeed(e.target.value)}
            />
            <button
              className="icon"
              aria-label="Randomize seed"
              title="Randomize seed"
              disabled={disabled}
              onClick={() => gen.setSeed(randomSeed())}
            >
              <Dices />
            </button>
          </div>
        </div>
        <div className="field">
          <label className="field-label" htmlFor="output-size">
            Output size
          </label>
          <select
            id="output-size"
            className="size"
            disabled={disabled}
            value={gen.size}
            title={gen.size + ' × ' + gen.size + ' pixels'}
            onChange={(event) => gen.setSize(Number(event.target.value))}
          >
            {PRESETS.map(({ pixels, label }) => (
              <option key={pixels} value={pixels}>
                {label} · {pixels} × {pixels}
              </option>
            ))}
          </select>
        </div>
      </div>
      <div className="bottom">
        {progress && (
          <div role="status" className="run-state">
            <div className="row">
              <span>{gen.stopping ? 'Stopping after the current step…' : progress.label}</span>
              {progress.fraction !== undefined && (
                <span>{Math.min(100, Math.max(0, Math.round(progress.fraction * 100)))}%</span>
              )}
            </div>
            <progress max={1} value={progress.fraction} aria-label={progress.label} />
            {progress.loadedBytes !== undefined && <small>{byteSize(progress.loadedBytes)} loaded</small>}
          </div>
        )}
        {gen.error && (
          <p role="alert" className="error">
            {gen.error}
          </p>
        )}
        {device === 'unavailable' && gen.reason !== gen.error && (
          <p className="note">
            {gen.reason}{' '}
            <a data-page="models" href={paths.models}>
              Browse CPU tools
            </a>
          </p>
        )}
        {progress ? (
          <button className="outline full" disabled={gen.stopping} onClick={gen.abort}>
            <Square /> Stop
          </button>
        ) : device === 'unavailable' ? (
          <button className="outline full" onClick={gen.check}>
            <RefreshCw /> Check WebGPU again
          </button>
        ) : (
          <button className="gold full" disabled={disabled || device !== 'ready'} onClick={gen.submit}>
            {gen.loading ? <LoaderCircle className="spin" /> : <Sparkles />}
            {gen.loading ? 'Releasing model…' : 'Generate image'}
          </button>
        )}
        {device !== 'unavailable' && !active && (
          <div className="hint">
            {gen.resident ? (
              <>
                <Check /> Model loaded{' '}
                <button onClick={gen.free} disabled={gen.loading}>
                  Free GPU
                </button>
              </>
            ) : (
              <>
                <Cpu /> Local generation <span>·</span> {model ? byteSize(model.sizeBytes) : '3.9 GB'} first
                download
              </>
            )}
          </div>
        )}
        {active && (
          <div className="hint">
            <Zap /> First runs may take several minutes
          </div>
        )}
      </div>
      {clear && (
        <Modal title="Remove cached model?" close={() => setClear(false)}>
          <p>
            This releases the GPU and deletes this website’s cached Bonsai weights. The next generation will need a
            new download. Your Studio workflows and recent pictures stay available.
          </p>
          <div className="row controls">
            <button className="outline" onClick={() => setClear(false)}>
              Cancel
            </button>
            <button
              className="gold"
              onClick={() => {
                setClear(false)
                void gen.clearCache()
              }}
            >
              Remove model
            </button>
          </div>
        </Modal>
      )}
    </div>
  )
}
