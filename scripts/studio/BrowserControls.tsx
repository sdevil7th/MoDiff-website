import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react'
import { Play, Square, RefreshCw } from 'lucide-react'
import { useFlowStore } from '../stores/useFlowStore'
import { useStudioStore } from '../stores/useStudioStore'
import { isBrowserTask, isMediaJob, mediaFormat, videoPreset, videoSummary, type MediaJob } from '../studio/browserRunContract'
import { INVITE } from '../studio/edition'
import { uploadBackendFile } from '../utils/backendUpload'
import {
  readBrowserRun,
  setBrowserParameters,
  setCaptionParameters,
  setMediaParameters,
  setMediaFiles,
} from '../studio/websiteRun'
import { ModiffButton } from '../ui'
import type { BrowserInventory, WebRunner } from '../studio/browserRunContract'
import './browser-controls.css'

type Run = ReturnType<typeof readBrowserRun>
type State = {
  inventory?: BrowserInventory
  run?: Run
  chosen?: boolean
  preview?: { url: string; token: string; text?: string }
  busy?: string
  error?: string
}
const embedded = parent !== window && Boolean(window.modiffLocalTransport)
let state: State = {}
const listeners = new Set<() => void>()
const subscribe = (f: () => void) => {
  listeners.add(f)
  return () => {
    listeners.delete(f)
  }
}
function update(next: Partial<State>) {
  state = { ...state, ...next }
  listeners.forEach((f) => f())
}
const key = (r: Run) => 'modiff.web.choice.1.' + r.task + '.' + r.modelNodeId
const memory = new Map<string, boolean>()
function chosen(r: Run) {
  // Undo can restore the desktop step count without changing the model node ID.
  if (
    r.task === 'text_to_image' &&
    (r.steps !== 4 ||
      r.width !== r.height ||
      ![512, 768, 1024].includes(r.width) ||
      r.seed < 0 ||
      r.seed > 0xffffffff)
  )
    return false
  if (
    isMediaJob(r) &&
    (r.steps !== (r.task === 'text_to_video' ? videoPreset.steps : 8) ||
      r.seed < 0 ||
      r.seed > 0xffffffff ||
      (r.task === 'text_to_audio' && r.duration !== 5) ||
      (r.task === 'edit_image' && (r.width !== 512 || r.height !== 512)))
  )
    return false
  const id = key(r)
  if (memory.has(id)) return memory.get(id) === true
  try {
    return localStorage.getItem(id) === 'selected'
  } catch {
    return false
  }
}
function refresh() {
  if (!embedded) return
  let run: Run | undefined, error: string | undefined
  try {
    run = readBrowserRun()
  } catch (e) {
    error = e instanceof Error ? e.message : 'Review the current workflow.'
  }
  const selected = run && chosen(run)
  if (run?.token === state.run?.token && error === state.error && selected === state.chosen) return
  update({ run, chosen: selected, error })
}
function select(run: Run, enabled: boolean) {
  if (enabled && run.task === 'text_to_image') {
    const size = run.width === run.height && [512, 768, 1024].includes(run.width) ? run.width : 512
    if (run.width !== size || run.height !== size || run.steps !== 4)
      setBrowserParameters({ size, seed: run.seed })
  }
  if (enabled && isMediaJob(run)) setMediaParameters(run)
  const id = key(run)
  memory.set(id, enabled)
  try {
    if (enabled) localStorage.setItem(id, 'selected')
    else localStorage.removeItem(id)
  } catch {
    /* In-memory selection still works. */
  }
  refresh()
}
export function useWebChoice() {
  const current = useSyncExternalStore(subscribe, () => state)
  const model = current.run && current.chosen ? current.inventory?.[current.run.task] : undefined
  return { ...current, model, embedded }
}
const notify = (type: string) => {
  if (embedded) parent.postMessage({ type }, location.origin)
}
const bridge: WebRunner = {
  sync(inventory) {
    update({ inventory })
    refresh()
  },
  review() {
    const run = readBrowserRun()
    if (!chosen(run)) throw Error('Choose a browser model first.')
    if (!INVITE && run.task === 'multi_image_reference_edit') {
      const images = run.files.map((path) => window.modiffLocalTransport.image(path))
      if (images.some((image) => !image)) throw Error('Reopen both reference images before running.')
      return { ...run, images: images as File[] }
    }
    if ('file' in run) {
      const image = run.file ? window.modiffLocalTransport.image(run.file) : undefined
      return { ...run, image }
    }
    return run
  },
  progress(busy) {
    update({ busy })
  },
  display(token, image) {
    const run = readBrowserRun()
    if (run.task === 'image_to_text' || !chosen(run) || token !== run.token || image.type !== 'image/png')
      return false
    return showResult(token, image)
  },
  displayMedia(token, blob) {
    const run = readBrowserRun()
    if (!isMediaJob(run) || !chosen(run) || token !== run.token || blob.type !== mediaFormat(run.task).type)
      return false
    return showResult(token, blob)
  },
  displayText(token, text) {
    const run = readBrowserRun()
    if (run.task !== 'image_to_text' || !chosen(run) || token !== run.token || !text.trim()) return false
    return showResult(token, new Blob([text], { type: 'text/plain;charset=utf-8' }), text)
  },
}
function showResult(token: string, file: Blob, text?: string) {
  if (state.preview) URL.revokeObjectURL(state.preview.url)
  update({ preview: { token, url: URL.createObjectURL(file), text } })
  // The user may still be zoomed in on Model Setup.
  requestAnimationFrame(() =>
    document.querySelector<HTMLButtonElement>('button[aria-label="Fit workflow in view"]')?.click(),
  )
  return true
}
if (embedded) Object.defineProperty(window, 'modiffBrowserRun', { value: Object.freeze(bridge) })

export function WebButtons() {
  const { model, busy, run } = useWebChoice()
  useEffect(() => {
    if (!embedded) return
    let timer: number | undefined
    function schedule() {
      clearTimeout(timer)
      timer = window.setTimeout(refresh, 80)
    }
    const a = useFlowStore.subscribe((now, prev) => {
      if (now.nodes !== prev.nodes || now.edges !== prev.edges) schedule()
    })
    const b = useStudioStore.subscribe((now, prev) => {
      if (
        now.activeWorkflowTabId !== prev.activeWorkflowTabId ||
        now.canvasTransition !== prev.canvasTransition ||
        now.workflowCanvasHydrated !== prev.workflowCanvasHydrated
      )
        schedule()
    })
    schedule()
    notify('modiff:inventory')
    return () => {
      a()
      b()
      clearTimeout(timer)
    }
  }, [])
  const title =
    busy ||
    model?.blocked ||
    (model
      ? 'Review ' + model.name + ' and run on this device'
      : run
        ? 'Choose a model in Model Setup'
        : 'Run this workflow in desktop MoDiff')
  return (
    <div className="web-runbar">
      <button
        type="button"
        data-testid="studio-run"
        title={title}
        disabled={!model || !!busy || !!model.blocked}
        onClick={() => notify('modiff:review')}
      >
        <Play size={16} />
        Run
      </button>
      <button
        type="button"
        data-testid="studio-stop"
        aria-label="Stop"
        title={busy || 'No browser task running'}
        disabled={!busy}
        onClick={() => notify('modiff:stop')}
      >
        <Square size={15} />
      </button>
    </div>
  )
}
function openPicker() {
  const button = Array.from(
    document.querySelectorAll<HTMLButtonElement>('.react-flow__node [data-run-picker="model"]'),
  ).find((b) => b.offsetWidth)
  if (!button) return false
  button.click()
  return true
}
export function WebReadiness() {
  const { run, model, busy } = useWebChoice()
  const [collapsed, setCollapsed] = useState(false)
  if (!run) return null
  return (
    <div className="web-note" data-testid="web-readiness">
      <span>
        {busy ||
          model?.blocked ||
          (model ? model.runtime + ' · ' + model.status : 'Choose a browser model to enable Run.')}
      </span>
      {collapsed && <span role="status">Expand Model Setup on the canvas to choose a model.</span>}
      <button type="button" onClick={() => setCollapsed(!openPicker())}>
        {model ? 'Change browser model' : 'Choose browser model'}
      </button>
    </div>
  )
}

const filters = ['All supported', 'Browser compatible', 'Downloaded', 'Desktop only'] as const
type Filter = (typeof filters)[number]
type Entry = { id: string; title: string; repo: string }
export function WebModels({
  task,
  query,
  close,
  entries,
}: {
  task?: string
  query: string
  close: () => void
  entries: Entry[]
}) {
  const { inventory, model, run, error } = useWebChoice()
  const [filter, setFilter] = useState<Filter>('All supported')
  const [problem, setProblem] = useState('')
  const available = isBrowserTask(task) ? inventory?.[task] : undefined
  const match =
    available &&
    (available.name + ' ' + available.repo + ' ' + available.runtime)
      .toLowerCase()
      .includes(query.trim().toLowerCase())
  const show = available && match && filter !== 'Desktop only' && (filter !== 'Downloaded' || available.cached)
  const desktop = filter === 'All supported' || filter === 'Desktop only'
  const issue =
    available?.blocked ||
    (run?.task !== task ? error || 'Use the original starter with its connected stages.' : undefined)
  useEffect(() => {
    notify('modiff:inventory')
  }, [])
  if (!embedded)
    return (
      <p className="web-note">
        Open the full Studio to check downloads and use browser models.
        <a href="/app/" target="_top">
          Open MoDiff Web
        </a>
      </p>
    )
  function choose(enabled: boolean) {
    try {
      const current = readBrowserRun()
      if (!run || run.token !== current.token || current.task !== task)
        throw Error('The workflow changed. Reopen Choose model.')
      select(current, enabled)
      close()
    } catch (e) {
      setProblem(e instanceof Error ? e.message : 'Could not select the model.')
    }
  }
  return (
    <div className="web-models">
      <div className="web-tabs">
        {filters.map((f) => (
          <ModiffButton
            key={f}
            aria-pressed={f === filter}
            tone={filter === f ? 'primary' : 'secondary'}
            onClick={() => setFilter(f)}
          >
            {f}
          </ModiffButton>
        ))}
        <button
          className="web-refresh"
          type="button"
          title="Refresh storage"
          aria-label="Refresh storage"
          onClick={() => notify('modiff:inventory')}
        >
          <RefreshCw size={16} />
        </button>
      </div>
      <p>
        Downloaded checks this site in this browser profile. Desktop files and other browsers have separate
        storage.
      </p>
      {problem && <p role="alert">{problem}</p>}
      {filter !== 'Desktop only' &&
        (!inventory ? (
          <p role="status">Checking browser storage…</p>
        ) : show && available ? (
          <div className="web-choice" data-testid="browser-model">
            <button type="button" disabled={!!issue} onClick={() => choose(true)} aria-pressed={!!model}>
              <span>
                <b>{available.name}</b>
                <small>{available.repo}</small>
              </span>
              <span>
                <strong>{available.runtime}</strong>
                <small>
                  {available.cached ? 'Downloaded' : available.status} · {available.bytes}
                </small>
              </span>
            </button>
            {issue ? (
              <p>{issue}</p>
            ) : (
              <p>
                {task === 'text_to_image'
                  ? 'Uses the positive prompt, square dimensions, seed and 4 steps. Selecting this model sets the step count to 4.'
                  : task === 'image_to_text'
                    ? 'Choose a PNG and ask a question about it. Read the answer on the canvas or download a text file.'
                    : task === 'depth_estimation'
                      ? 'Use a PNG in Media Input to create a relative depth map.'
                      : task === 'text_to_video'
                        ? `Experimental MP4 clip. ${videoSummary} · ${videoPreset.steps} steps. This can take several minutes. Desktop frame settings remain separate.`
                        : task === 'text_to_audio'
                          ? 'Experimental music generator. Selection sets a five-second clip and eight steps. Edit the musical prompt and optional lyrics.'
                          : !INVITE && 'Private research evaluation only. Select to use 512 × 512 and eight steps. Use Picture 1 and Picture 2 to refer to your images.'}{' '}
                Review before download. The browser choice stays local to this draft.
              </p>
            )}
            {model && (
              <button className="web-reset" type="button" onClick={() => choose(false)}>
                Return to desktop settings
              </button>
            )}
          </div>
        ) : (
          <div role="status" className="web-empty">
            <p>
              {!available
                ? 'This task requires desktop MoDiff. You can edit and export it here.'
                : !match
                  ? 'No browser model matches this search.'
                  : filter === 'Downloaded'
                    ? 'No complete download for this task in this browser. Select a browser model, then Run to review the download.'
                    : 'No compatible browser models.'}
            </p>
            {available && filter === 'Downloaded' && (
              <ModiffButton onClick={() => setFilter('Browser compatible')}>Browse browser models</ModiffButton>
            )}
          </div>
        ))}
      {desktop && (
        <div className="web-desktop">
          <b>Desktop only · catalog</b>
          <p>Choose these models in the desktop app after exporting the draft.</p>
          <div className="web-list">
            {entries.map((entry) => (
              <div key={entry.id}>
                <b>{entry.title}</b>
                <small>{entry.repo}</small>
              </div>
            ))}
            {!entries.length && <p>No desktop models match this search.</p>}
          </div>
        </div>
      )}
    </div>
  )
}

function Settings({ run }: { run: Extract<Run, { task: 'text_to_image' }> }) {
  const [value, setValue] = useState(String(run.seed))
  const [error, setError] = useState('')
  useEffect(() => {
    setValue(String(run.seed))
  }, [run.seed])
  function commit(size: number, seed: string) {
    try {
      if (!/^\d{1,10}$/.test(seed) || Number(seed) > 4294967295)
        throw Error('Use a whole seed from 0 to 4294967295.')
      const current = readBrowserRun()
      if (current.token !== run.token) throw Error('The workflow changed. Try again.')
      setBrowserParameters({ size, seed: Number(seed) })
      setError('')
      refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not update generation settings.')
      setValue(String(run.seed))
    }
  }
  return (
    <div className="web-fields nodrag nowheel">
      <label>
        Output size
        <select aria-label="Output size" value={run.width} onChange={(e) => commit(Number(e.target.value), value)}>
          {[512, 768, 1024].map((s) => (
            <option key={s} value={s}>
              {s} × {s}
            </option>
          ))}
        </select>
      </label>
      <label>
        Seed
        <input
          aria-label="Seed"
          inputMode="numeric"
          maxLength={10}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onBlur={() => {
            if (value !== String(run.seed)) commit(run.width, value)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur()
          }}
        />
      </label>
      <span>4 steps · WebGPU</span>
      {error && <span role="alert">{error}</span>}
    </div>
  )
}

function CaptionFields({ run }: { run: Extract<Run, { task: 'image_to_text' }> }) {
  const [prompt, setPrompt] = useState(run.prompt)
  const [limit, setLimit] = useState(String(run.maxNewTokens))
  const [error, setError] = useState('')
  useEffect(() => setPrompt(run.prompt), [run.prompt])
  useEffect(() => setLimit(String(run.maxNewTokens)), [run.maxNewTokens])
  function commit() {
    try {
      if (readBrowserRun().token !== run.token) throw Error('The workflow changed. Try again.')
      if (!/^\d{1,3}$/.test(limit) || Number(limit) < 1 || Number(limit) > 256)
        throw Error('Use a whole number between 1 and 256.')
      setCaptionParameters({ prompt, maxNewTokens: Number(limit) })
      setLimit(String(Number(limit)))
      setError('')
      refresh()
    } catch (e) {
      setPrompt(run.prompt)
      setLimit(String(run.maxNewTokens))
      setError(e instanceof Error ? e.message : 'Could not change the caption settings.')
    }
  }
  return (
    <>
      <label>
        Caption prompt
        <textarea
          aria-label="Caption prompt"
          rows={3}
          maxLength={1200}
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          onBlur={commit}
        />
      </label>
      <label>
        Max new tokens
        <input
          type="number"
          aria-label="Max new tokens"
          min={1}
          max={256}
          step={1}
          value={limit}
          onChange={(e) => setLimit(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur()
          }}
        />
      </label>
      {error && <span role="alert">{error}</span>}
    </>
  )
}

export function BrowserBody({ id, children }: { id: string; children: ReactNode }) {
  const { run, model, preview, busy } = useWebChoice()
  const [error, setError] = useState('')
  if (!model || !run) return <>{children}</>
  if (run.task === 'image_to_text' && id === run.outputNodeId)
    return (
      <div className="web-fields nodrag nowheel">
        <CaptionFields run={run} key={run.generationNodeId} />
        {busy && <span role="status">{busy}</span>}
        {preview?.token === run.token && preview.text ? (
          <>
            <div className="web-caption" data-testid="caption-result">
              {preview.text}
            </div>
            <a href={preview.url} download="modiff-caption.txt">
              Download TXT
            </a>
          </>
        ) : (
          <span>Run to see the answer here.</span>
        )}
      </div>
    )
  if (isMediaJob(run)) {
    if (id === run.outputNodeId) {
      const format = mediaFormat(run.task)
      return (
        <div className="web-fields nodrag nowheel">
          {busy && <span role="status">{busy}</span>}
          {preview?.token === run.token ? (
            <>
              {run.task === 'text_to_video' ? (
                <video
                  data-testid="media-result"
                  aria-label="Generated video"
                  className="web-result"
                  controls
                  playsInline
                  src={preview.url}
                />
              ) : run.task === 'text_to_audio' ? (
                <audio
                  data-testid="media-result"
                  aria-label="Generated music"
                  style={{ width: '100%' }}
                  controls
                  src={preview.url}
                />
              ) : !INVITE && (
                <img data-testid="media-result" className="web-result" src={preview.url} alt="Edited image" />
              )}
              <a href={preview.url} download={'modiff-result.' + format.ext}>
                Download {format.ext.toUpperCase()}
              </a>
            </>
          ) : (
            <span>Run to preview the result here.</span>
          )}
        </div>
      )
    }
    if (id === run.promptNodeId || id === run.generationNodeId)
      return <MediaFields key={id} run={run} promptStage={id === run.promptNodeId} />
    if (!INVITE && run.task === 'multi_image_reference_edit' && id === run.inputNodeId) return <References run={run} />
  }
  if (id === run.outputNodeId)
    return (
      <div className="web-fields nodrag nowheel">
        {busy && <span role="status">{busy}</span>}
        {preview?.token === run.token ? (
          <>
            <img className="web-result" src={preview.url} alt="Browser result" />
            <a href={preview.url} download="modiff-result.png">
              Download PNG
            </a>
          </>
        ) : (
          <span>
            {preview ? 'Draft changed. Run again for a current preview.' : 'Run to preview the result here.'}
          </span>
        )}
      </div>
    )
  if (id === run.generationNodeId)
    return run.task === 'text_to_image' ? (
      <Settings run={run} />
    ) : (
      <div className="web-fields">
        <b>Relative depth</b>
        <span>CPU · Match input size</span>
      </div>
    )
  if (id === run.modelNodeId)
    return (
      <>
        <div className="web-model-fields">{children}</div>
        <div className="web-fields">
          <span>
            {model.runtime} · {model.status}
          </span>
          <span>Local browser choice. Select a desktop model after export.</span>
        </div>
      </>
    )
  if (run.task === 'text_to_image' && id === run.promptNodeId)
    return <div className="web-prompt-fields">{children}</div>
  if ('file' in run && id === run.inputNodeId) {
    const file = window.modiffLocalTransport.image(run.file)
    return (
      <div className="web-fields nodrag nowheel">
        <label className="web-png-picker">
          {file ? 'Replace PNG' : 'Choose PNG'}
          <input
            type="file"
            aria-label="Source PNG"
            accept="image/png"
            onChange={async (e) => {
              const next = e.target.files?.[0]
              e.target.value = ''
              if (!next) return
              try {
                if (!window.modiffAuthoring) throw Error('Studio is loading.')
                await window.modiffAuthoring.addPng(next, { token: run.token, nodeId: run.inputNodeId })
                setError('')
                refresh()
              } catch (e) {
                setError(e instanceof Error ? e.message : 'Could not open this PNG.')
              }
            }}
          />
        </label>
        {file ? (
          <Source file={file} />
        ) : (
          <span>Choose a PNG up to 16 MiB. Reopen the source after reloading Studio.</span>
        )}
        {error && <span role="alert">{error}</span>}
      </div>
    )
  }
  return <>{children}</>
}
function MediaFields({
  run,
  promptStage,
}: {
  run: Extract<Run, { task: MediaJob['task'] }>
  promptStage: boolean
}) {
  const [prompt, setPrompt] = useState(run.prompt)
  const second = run.task === 'text_to_audio' ? run.lyrics : run.task === 'text_to_video' ? run.negativePrompt : ''
  const [extra, setExtra] = useState(second)
  const [seed, setSeed] = useState(String(run.seed))
  const [error, setError] = useState('')
  useEffect(() => setSeed(String(run.seed)), [run.seed])
  useEffect(() => setPrompt(run.prompt), [run.prompt])
  useEffect(() => setExtra(second), [second])
  const music = run.task === 'text_to_audio'
  function commit() {
    try {
      if (readBrowserRun().token !== run.token) throw Error('Workflow changed. Check the current values.')
      if (!/^\d{1,10}$/.test(seed)) throw Error('Use a whole seed from 0 to 4294967295.')
      setMediaParameters({
        task: run.task,
        prompt,
        seed: Number(seed),
        ...(music ? { lyrics: extra } : { negativePrompt: extra }),
      })
      setError('')
      refresh()
    } catch (e) {
      setPrompt(run.prompt)
      setExtra(second)
      setSeed(String(run.seed))
      setError(e instanceof Error ? e.message : 'Could not update the settings.')
    }
  }
  return (
    <div className="web-fields nodrag nowheel">
      {promptStage ? (
        <>
          <label>
            {music ? 'Music prompt' : 'Prompt'}
            <textarea
              rows={4}
              maxLength={1200}
              aria-label="Browser prompt"
              placeholder={music ? 'Genre, mood and instruments' : 'Describe the result'}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              onBlur={commit}
            />
          </label>
          {music || run.task === 'text_to_video' ? (
            <label>
              {music ? 'Lyrics (optional)' : 'Negative prompt'}
              <textarea
                rows={3}
                aria-label={music ? 'Lyrics' : 'Negative prompt'}
                maxLength={music ? 2000 : 1200}
                value={extra}
                onChange={(e) => setExtra(e.target.value)}
                onBlur={commit}
              />
            </label>
          ) : !INVITE && (
            <span>Describe the edit. Refer to inputs by number, starting with Picture 1.</span>
          )}
        </>
      ) : (
        <>
          <label>
            Seed
            <input
              aria-label="Seed"
              inputMode="numeric"
              maxLength={10}
              value={seed}
              onChange={(e) => setSeed(e.target.value)}
              onBlur={commit}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.currentTarget.blur()
              }}
            />
          </label>
          <span>
            {music
              ? '5 s · Stereo music'
              : run.task === 'text_to_video'
                ? videoSummary
                : !INVITE && '512 × 512 · Research evaluation'}{' '}
            · {run.steps} steps
          </span>
        </>
      )}
      {error && <span role="alert">{error}</span>}
    </div>
  )
}

function References({ run }: { run: Extract<Run, { task: 'multi_image_reference_edit' }> }) {
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  function assign(files: string[]) {
    try {
      setMediaFiles({ token: run.token, files })
      refresh()
      setError('')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Cannot set references.')
    }
  }
  const files = run.files.map((path) => window.modiffLocalTransport.image(path))
  return (
    <div className="web-fields nodrag nowheel">
      <label className="web-png-picker">
        {loading ? 'Loading…' : 'Choose two PNGs'}
        <input
          type="file"
          aria-label="Source PNG"
          multiple
          accept="image/png"
          disabled={loading}
          onChange={async (e) => {
            const selected = Array.from(e.target.files || [])
            e.target.value = ''
            if (!selected.length) return
            if (selected.length !== 2) {
              setError('Select two PNGs together.')
              return
            }
            setLoading(true)
            try {
              const paths = await Promise.all(
                selected.map(async (file) => {
                  const [path] = await uploadBackendFile(file, 'images')
                  if (!path) throw Error('Could not open this image.')
                  return path
                }),
              )
              assign(paths)
            } catch (e) {
              setError(e instanceof Error ? e.message : 'Could not open both images.')
            } finally {
              setLoading(false)
            }
          }}
        />
      </label>
      {files.map((file, i) => (
        <div key={run.files[i]}>
          <span>Picture {i + 1}</span>
          {file ? <Source file={file} /> : <span> · Reopen both images</span>}
        </div>
      ))}
      {files.length === 2 && (
        <button className="web-reset" onClick={() => assign([...run.files].reverse())}>
          Swap order
        </button>
      )}
      {files.length > 0 && (
        <button className="web-reset" onClick={() => assign([])}>
          Clear references
        </button>
      )}
      <span>Clear both temporary references before export. Relink them on desktop.</span>
      {error && <span role="alert">{error}</span>}
    </div>
  )
}
function Source({ file }: { file: File }) {
  const [src, setSrc] = useState('')
  useEffect(() => {
    const url = URL.createObjectURL(file)
    setSrc(url)
    return () => URL.revokeObjectURL(url)
  }, [file])
  return src ? <img className="web-result" src={src} alt="Source PNG" /> : null
}
