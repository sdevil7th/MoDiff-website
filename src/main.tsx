import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { HubAccessDialog } from './HubAccessDialog'
import {
  ArrowDownToLine,
  LibraryBig,
  Boxes,
  FileDown,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleHelp,
  Copy,
  Download,
  Expand,
  ExternalLink,
  Image as ImageIcon,
  Images,
  LoaderCircle,
  MessageSquarePlus,
  Compass,
  PanelRightClose,
  PanelRightOpen,
  Sparkles,
  Workflow,
  X,
} from 'lucide-react'
import '@fontsource-variable/manrope'
import './style.css'
import { useLibrary, Library, OpenImage, EditImage, SaveToLibrary } from './library'
import { UpscaleDialog } from './UpscaleDialog'
import { Tools, Models, ToolDialog } from './LocalTools'
import { DraftDialog, type DraftAction } from './DraftDialog'
import { QuickStart } from './QuickStart'
import { BetaFeedback } from './BetaFeedback'
import { BETA_VERSION } from './release'
import { INVITE } from './edition'
import { type AssistTask } from './assist'
import { authoring, problem, selectedImage, type Destination } from './authoring'
import './integration.css'
import { currentPage, downloadFile, paths, pngFile, safeName, studioEvent } from './core'
import type { Page, Picture } from './core'
import { Consent, Generator, Modal } from './Generator'
import { StudioRun } from './StudioRun'
import { useGenerator } from './useGenerator'
import gallery from './gallery.json'
import { allowSpaceShell } from './space-frame'

const titles = {
  models: 'Models',
  library: 'Library',
  playground: 'Playground',
  studio: 'Studio',
  examples: 'Examples',
  install: 'Get started',
}
const items: Picture[] = gallery
const repo = 'https://github.com/sdevil7th/MoDiff'
const install = repo + '/tree/fix-ui-ux-issues#install-and-run'
const client = 'https://github.com/sdevil7th/MoDiff-client'
type LinkProps = { page: Page; children: ReactNode; className?: string }
type HelpTopic = 'privacy' | 'desktop' | 'feedback' | { review: boolean }
function Link({ page, children, className }: LinkProps) {
  return (
    <a href={paths[page]} data-page={page} className={className}>
      {children}
    </a>
  )
}

function Source({ picture: p }: { picture: Picture }) {
  return p.blob ? (
    <span>Local image</span>
  ) : (
    <a href={p.source} target="_blank" rel="noreferrer">
      {p.credit} <ExternalLink />
    </a>
  )
}

function App() {
  const [page, setPage] = useState<Page | undefined>(() => currentPage(location.pathname))
  const [seenStudio, setSeenStudio] = useState(page === 'studio')
  const [panel, setPanel] = useState(false)
  const [selected, setSelected] = useState<Picture>(items[0])
  const [historyItems, setHistoryItems] = useState<Picture[]>([])
  const [expanded, setExpanded] = useState(false)
  const [help, setHelp] = useState<HelpTopic>()
  const [message, setMessage] = useState('')
  const [sending, setSending] = useState(false)
  const [saving, setSaving] = useState(false)
  const [copied, setCopied] = useState(false)
  const [manualCopy, setManualCopy] = useState('')
  const [action, setAction] = useState<DraftAction>()
  const [tool, setTool] = useState<AssistTask | 'upscale'>()
  const library = useLibrary()
  const drafts = useRef(new Map<string, { prompt: string; seed: string; size: number }>())
  const [ready, setReady] = useState(false)
  const frame = useRef<HTMLIFrameElement>(null)
  const panelToggle = useRef<HTMLButtonElement>(null)
  const closeGenerator = useRef<HTMLButtonElement>(null)
  const generatorPanel = useRef<HTMLElement>(null)
  const thumbs = useRef<HTMLDivElement>(null)
  const waiting = useRef<Blob | null>(null)
  const [showRecent, setShowRecent] = useState(false)
  const [studioError, setStudioError] = useState(false)
  const pageNow = useRef(page)
  const noticeTimer = useRef<number>(0)
  const say = useCallback((text: string) => {
    clearTimeout(noticeTimer.current)
    setMessage(text)
    noticeTimer.current = window.setTimeout(() => setMessage(''), 5300)
  }, [])
  function change(to: Page | undefined, push = true) {
    if (to === 'studio') setSeenStudio(true)
    else if (waiting.current) {
      waiting.current = null
      setSending(false)
    }
    if (push && to && location.pathname !== paths[to]) window.history.pushState({}, '', paths[to])
    setPage(to)
    pageNow.current = to
    setExpanded(false)
    setHelp(undefined)
    setManualCopy('')
    setAction(undefined)
    setTool(undefined)
    setMessage('')
    setPanel(false)
    document.getElementById('page-top')?.focus({ preventScroll: true })
    window.scrollTo(0, 0)
  }
  useEffect(() => {
    document.title = 'MoDiff Web beta — ' + (page ? titles[page] : 'Page not found')
    const goBack = () => change(currentPage(location.pathname), false)
    window.addEventListener('popstate', goBack)
    return () => window.removeEventListener('popstate', goBack)
  }, [page])
  useEffect(() => {
    if (library.error) say(library.error)
  }, [library.error, say])
  function newResult(p: Picture) {
    library.remember(p)
    openResult(p)
  }
  function openResult(p: Picture, fromStudio = false) {
    setHistoryItems((prev) => [p, ...prev])
    pick(p)
    setExpanded(false)
    if (pageNow.current === 'playground') window.scrollTo(0, 0)
    else if (pageNow.current === 'studio') {
      generatorPanel.current?.scrollTo({ top: 0 })
      if (!fromStudio) say('Image ready. Use Send to canvas to place it.')
    }
  }
  const gen = useGenerator(items[0], newResult)
  const maxResults = 8
  useEffect(() => {
    if (historyItems.length > maxResults) {
      for (const p of historyItems.slice(maxResults)) {
        URL.revokeObjectURL(p.src)
        drafts.current.delete(p.id)
      }
      setHistoryItems(historyItems.slice(0, maxResults))
    }
  }, [historyItems])
  const strip = showRecent ? historyItems : items
  const which = strip.findIndex((p) => p.id === selected.id)
  const inStudio = page === 'studio'
  function closePanel() {
    setPanel(false)
    panelToggle.current?.focus()
  }
  useEffect(() => {
    if (!panel || !inStudio) return
    closeGenerator.current?.focus({ preventScroll: true })
    const screen = window.matchMedia('(max-width:900px)')
    const editor = frame.current
    const refresh = () => {
      if (editor) editor.inert = screen.matches
    }
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.querySelector('dialog[open]')) closePanel()
    }
    refresh()
    screen.addEventListener('change', refresh)
    document.addEventListener('keydown', escape)
    return () => {
      if (editor) editor.inert = false
      screen.removeEventListener('change', refresh)
      document.removeEventListener('keydown', escape)
    }
  }, [panel, inStudio])
  useEffect(() => {
    const strip = thumbs.current
    const selectedThumb = strip?.querySelector<HTMLElement>('button[aria-pressed=true]')
    if (!strip || !selectedThumb || strip.scrollWidth <= strip.clientWidth) return
    strip.scrollLeft +=
      selectedThumb.getBoundingClientRect().left -
      strip.getBoundingClientRect().left -
      (strip.clientWidth - selectedThumb.offsetWidth) / 2
  }, [selected, page])
  const editor = useCallback(() => authoring(frame.current), [])
  function quickStart() {
    // The workflow picker opens over an empty canvas. Offer direct export
    // only when a known source proves there is already something to review.
    if (inStudio && ready) {
      try {
        const { prompts, inputs } = editor().inspect()
        if (prompts.length || inputs.length) return setHelp({ review: true })
      } catch {
        // A canvas transition need not block the other starting points.
      }
    }
    setHelp({ review: false })
  }
  function inspect(mode: 'export' | 'prompt') {
    try {
      const draft = editor().inspect()
      if (mode === 'prompt' && !draft.prompts.length)
        throw Error('Choose a workflow with a populated, unconnected positive prompt.')
      setAction({ mode, draft })
    } catch (e) {
      say(problem(e))
    }
  }
  const send = useCallback(
    async (file: Blob, target: Destination) => {
      setSending(true)
      try {
        await editor().addPng(file, target)
        setPanel(false)
        say(
          'Image added to ' +
            ('newWorkflow' in target ? 'a new workflow.' : 'Media Input. Undo is available.') +
            ' Save the PNG separately before reloading.',
        )
      } finally {
        setSending(false)
      }
    },
    [editor, say],
  )
  const chooseTarget = useCallback(
    (file: Blob) => {
      try {
        const draft = editor().inspect()
        if (draft.inputs.length) setAction({ mode: 'send', file, draft })
        else void send(file, { newWorkflow: true }).catch((e) => say(problem(e)))
      } catch (e) {
        say(problem(e))
      }
    },
    [editor, send, say],
  )
  function pick(p: Picture) {
    if (p.id === selected.id) return
    drafts.current.set(selected.id, { prompt: gen.prompt, seed: gen.seed, size: gen.size })
    setSelected(p)
    setShowRecent(!!p.blob)
    gen.edit(p, drafts.current.get(p.id))
  }
  function advance(direction: number) {
    pick(strip[(which + direction + strip.length) % strip.length])
  }
  const closeImage = () => setExpanded(false)
  const onSelection = useEffectEvent(
    async (
      type: 'modiff:prompt' | 'modiff:image' | 'modiff:insert',
      data: { token?: unknown; nodeId?: unknown },
    ) => {
      if (!inStudio || !ready || tool || action || gen.job || document.querySelector('dialog[open]')) return
      if (saving || sending || gen.loading || gen.progress) return say('Wait for the current task to finish.')
      const { token, nodeId } = data
      if (typeof token !== 'string' || typeof nodeId !== 'string') return
      try {
        const draft = editor().inspect()
        const choices = type === 'modiff:prompt' ? draft.prompts : draft.inputs
        if (token !== draft.token || !choices.some((c) => c.nodeId === nodeId && c.selected))
          throw Error('The selection changed. Choose a node again.')
        if (type === 'modiff:prompt') {
          setPanel(true)
          setAction({ mode: 'prompt', draft })
        } else if (type === 'modiff:insert') {
          await takeImage()
        } else {
          setSaving(true)
          try {
            const picture = await selectedImage(frame.current, token, nodeId)
            if (pageNow.current !== 'studio') {
              URL.revokeObjectURL(picture.src)
              return
            }
            setPanel(true)
            openResult(picture)
            say('Media Input copied. Choose a tool to work on this image.')
          } finally {
            setSaving(false)
          }
        }
      } catch (error) {
        say(problem(error))
      }
    },
  )
  const navigateStudio = useEffectEvent((type: string) => {
    if (pageNow.current !== 'studio' || !ready || document.querySelector('dialog[open]')) return
    if (type === 'modiff:models') change('models')
    if (type === 'modiff:library') change('library')
    if (type === 'modiff:export') inspect('export')
  })
  useEffect(() => {
    function receive(event: MessageEvent) {
      const type = studioEvent(event, location.origin, frame.current?.contentWindow)
      if (type) navigateStudio(type)
      if (type === 'modiff:prompt' || type === 'modiff:image' || type === 'modiff:insert')
        void onSelection(type, event.data)
      if (type === 'modiff:studio-ready') setReady(true)
      if (type === 'modiff:studio-error') setStudioError(true)
      if (type === 'modiff:generate') {
        setPanel(true)
        setTimeout(() => document.getElementById('prompt')?.focus(), 100)
      }
    }
    window.addEventListener('message', receive)
    return () => window.removeEventListener('message', receive)
    // React 19 Effect Events always read the latest selection and must stay out of dependencies.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  useEffect(() => {
    if (!seenStudio || ready || studioError) return
    const fail = window.setTimeout(() => {
      setStudioError(true)
      waiting.current = null
      setSending(false)
    }, 22000)
    return () => clearTimeout(fail)
  }, [ready, seenStudio, studioError])
  useEffect(() => {
    if (!ready || !inStudio || !waiting.current) return
    const file = waiting.current
    waiting.current = null
    setSending(false)
    chooseTarget(file)
  }, [inStudio, ready, sending, chooseTarget])
  async function takeImage(p: Picture = selected) {
    if (saving || sending) return
    setSaving(true)
    try {
      const file = await pngFile(p)
      waiting.current = file
      setSending(true)
      change('studio')
    } catch (e) {
      say(problem(e))
    } finally {
      setSaving(false)
    }
  }
  async function save() {
    if (saving) return
    setSaving(true)
    try {
      downloadFile(await pngFile(selected), safeName(selected.id))
      say('PNG download requested.')
    } catch {
      say('Could not save this image. Please try again.')
    } finally {
      setSaving(false)
    }
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(selected.prompt)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1800)
    } catch {
      setManualCopy(selected.prompt)
    }
  }
  const copyPrompt = (
    <button className="icon" title="Copy suggested prompt" aria-label="Copy suggested prompt" onClick={copy}>
      {copied ? <Check /> : <Copy />}
    </button>
  )
  const pictureSrc = (p: Picture, kind: 'thumb' | 'preview') =>
    p.blob ? p.src : (gallery.find((g) => g.id === p.id)?.[kind] ?? p.src)
  const saveButton = (
    <button className="icon" aria-label="Download PNG" title="Download PNG" disabled={saving} onClick={save}>
      <Download />
    </button>
  )
  const openStudio = (
    <button className="outline to-studio" disabled={saving || sending} onClick={() => void takeImage()}>
      <Workflow />
      {inStudio ? 'Send to canvas' : 'Use in Studio'}
      <ArrowUpRight />
    </button>
  )
  const busy = !!gen.progress || gen.loading || saving || sending
  const controls = (
    <>
      <Tools open={setTool} disabled={busy} />
      <Generator gen={gen} />
    </>
  )
  return (
    <div
      id="page-top"
      tabIndex={-1}
      className={'app ' + (inStudio ? 'in-studio' : '')}
      onClick={(e) => {
        if (e.defaultPrevented || e.metaKey || e.shiftKey || e.altKey || e.ctrlKey || e.button !== 0) return
        const dest = (e.target as Element).closest<HTMLAnchorElement>('a[data-page]')?.dataset.page
        if (dest && Object.hasOwn(paths, dest)) {
          e.preventDefault()
          change(dest as Page)
        }
      }}
    >
      <header className="top">
        <Link className="brand" page="studio">
          <img src="/modiff.svg" width="38" height="29" alt="" />
          MoDiff <span>Web beta</span>
        </Link>
        <nav aria-label="Workspace">
          {(
            [
              ['studio', Workflow],
              ['playground', Sparkles],
              ['models', Boxes],
              ['library', LibraryBig],
              ['examples', Images],
            ] as const
          ).map(([key, Icon]) => (
            <a key={key} href={paths[key]} data-page={key} aria-current={page === key ? 'page' : undefined}>
              <Icon />
              {titles[key]}
              {gen.progress && key === 'playground' && <LoaderCircle className="spin" />}
            </a>
          ))}
        </nav>
        <div className="top-actions">
          <button
            className="icon"
            title="About this beta"
            aria-label="About this beta"
            aria-haspopup="dialog"
            onClick={() => setHelp('privacy')}
          >
            <CircleHelp />
          </button>
          {inStudio && (
            <button
              className="icon"
              disabled={!ready || sending}
              onClick={() => inspect('export')}
              title="Export draft"
              aria-label="Export draft"
            >
              <FileDown />
              <span>Export draft</span>
            </button>
          )}
          {inStudio ? (
            <button
              className="gold compact"
              ref={panelToggle}
              onClick={() => setPanel(!panel)}
              aria-expanded={panel}
            >
              {panel ? <PanelRightClose /> : <PanelRightOpen />}Generate
            </button>
          ) : (
            <Link className="outline compact" page="install">
              <ArrowDownToLine /> Install MoDiff
            </Link>
          )}
        </div>
      </header>
      {page === 'playground' && (
        <main className="workspace">
          <section className="artspace" aria-label="Image preview">
            <div className="row canvas-bar">
              <h1>
                <ImageIcon />
                {selected.title}
              </h1>
              <div className="row commands">
                <OpenImage onOpen={openResult} disabled={busy} />
                <EditImage picture={selected} onApply={newResult} disabled={busy} />
                <SaveToLibrary library={library} picture={selected} prompt={gen.prompt} disabled={busy} />
                {copyPrompt}
                {saveButton}
                <button
                  className="icon"
                  title="Expand image"
                  aria-label="Expand image"
                  onClick={() => setExpanded(true)}
                >
                  <Expand />
                </button>
                {openStudio}
              </div>
            </div>
            <div className="artboard">
              <button
                className="art"
                onClick={() => setExpanded(true)}
                aria-label={'View full image of ' + selected.title}
              >
                <img className="back-image" alt="" aria-hidden src={pictureSrc(selected, 'preview')} />
                <img className="hero" alt={selected.alt} src={pictureSrc(selected, 'preview')} />
              </button>
              <span className="art-tag">
                {selected.blob ? 'On device' : 'Example'}
                <b /> {selected.model}
              </span>
              {strip.length > 1 && (
                <>
                  <button aria-label="Previous image" onClick={() => advance(-1)} className="round prev">
                    <ChevronLeft />
                  </button>
                  <button aria-label="Next image" onClick={() => advance(1)} className="round next">
                    <ChevronRight />
                  </button>
                </>
              )}
            </div>
            <div className="row metadata">
              <Source picture={selected} />
              <span>
                {selected.width} × {selected.height}{' '}
                {selected.seed !== undefined ? ' · Seed ' + selected.seed : ''}
              </span>
            </div>
            <div className="row strip-top">
              <div className="row strip-tabs">
                <button
                  aria-pressed={!showRecent}
                  onClick={() => {
                    if (showRecent) pick(items[0])
                  }}
                >
                  Examples
                </button>
                {historyItems.length > 0 && (
                  <button
                    aria-pressed={showRecent}
                    onClick={() => {
                      if (!showRecent) pick(historyItems[0])
                    }}
                  >
                    Recent ({historyItems.length})
                  </button>
                )}
              </div>
              {showRecent ? (
                <small>Last 8 in this tab</small>
              ) : (
                <Link page="examples">
                  Browse all <ArrowRight />
                </Link>
              )}
            </div>
            <div ref={thumbs} className="strip">
              {strip.map((p) => (
                <button
                  key={p.id}
                  title={p.title}
                  aria-label={'Select ' + p.title + (p.seed !== undefined ? ' seed ' + p.seed : '')}
                  aria-pressed={selected.id === p.id}
                  onClick={() => pick(p)}
                >
                  <img alt="" src={pictureSrc(p, 'thumb')} />
                </button>
              ))}
            </div>
            <div className="foot">
              <span>MoDiff · Browser preview</span>
              <a href="/gallery/credits.txt" rel="noreferrer" target="_blank">
                Gallery credits
              </a>
              <a href={repo} rel="noreferrer" target="_blank">
                GitHub <ArrowUpRight />
              </a>
            </div>
          </section>
          <aside className="side">{controls}</aside>
        </main>
      )}
      {seenStudio && (
        <main hidden={!inStudio} className="studio">
          <div className="frame-wrap">
            <iframe
              title="MoDiff workflow editor"
              ref={frame}
              src="/studio/"
              sandbox="allow-same-origin allow-scripts allow-downloads"
              allow="camera 'none'; microphone 'none'"
              referrerPolicy="no-referrer"
            />
            {!ready && (
              <div className="loading" role="status">
                {studioError ? (
                  <>
                    <span>Studio couldn't open.</span>
                    <button
                      className="outline"
                      onClick={() => {
                        setStudioError(false)
                        if (frame.current) frame.current.src = '/studio/'
                      }}
                    >
                      Retry Studio
                    </button>
                  </>
                ) : (
                  <>
                    <LoaderCircle className="spin" />
                    Opening MoDiff Studio…
                  </>
                )}
              </div>
            )}
            <div className="studio-status">
              <button className="start-button" aria-haspopup="dialog" onClick={quickStart}>
                <Compass /> Quick start
              </button>
              <span>Choose Runs in browser under New to find compatible tasks. Run full graphs in desktop MoDiff.</span>
              <Link page="install">
                Install MoDiff <ArrowUpRight />
              </Link>
            </div>
          </div>
          {inStudio && panel && (
            <aside className="side studio-side" ref={generatorPanel}>
              <div className="row panel-head">
                <h1>Generate</h1>
                <button className="icon" ref={closeGenerator} aria-label="Close generator" onClick={closePanel}>
                  <X />
                </button>
              </div>
              <div className={'panel-picture' + (selected.blob ? ' result-picture' : '')}>
                <button aria-label="View selected image" onClick={() => setExpanded(true)}>
                  <img alt={selected.alt} src={pictureSrc(selected, 'thumb')} />
                  {selected.blob && <Expand />}
                </button>
                <div>
                  <b>{selected.title}</b>
                  <small>{selected.blob ? selected.width + ' × ' + selected.height : 'Gallery example'}</small>
                </div>
                <SaveToLibrary library={library} picture={selected} prompt={gen.prompt} disabled={busy} />
                {saveButton}
              </div>
              {openStudio}
              <div className="studio-import">
                <span>Use one prompt with Bonsai. Full graph runs require desktop MoDiff.</span>
                <button
                  className="mini"
                  disabled={!ready || !!gen.progress || gen.loading}
                  onClick={() => inspect('prompt')}
                >
                  <Copy /> Use Studio prompt
                </button>
              </div>
              {controls}
            </aside>
          )}
        </main>
      )}
      {page === 'library' && (
        <Library
          library={library}
          onOpen={(p) => {
            change('playground')
            openResult(p)
          }}
          onStudio={(p) => void takeImage(p)}
        />
      )}
      {page === 'models' && (
        <Models
          open={setTool}
          disabled={busy}
          device={gen.device}
          checkDevice={gen.check}
          checked={gen.checked}
          active={!!tool}
          resident={gen.resident}
          removeGeneration={gen.clearCache}
          cacheMessage={gen.cacheMessage}
          reason={gen.reason}
          generate={() => change('playground')}
        />
      )}
      {page === 'examples' && (
        <main className="paper">
          <div className="row">
            <h1>Examples</h1>
            <a className="sub" href="/gallery/credits.txt" target="_blank" rel="noreferrer">
              Gallery credits <ArrowUpRight />
            </a>
          </div>
          <p>Explore images made in MoDiff. Choose one to load a suggested prompt in the Playground.</p>
          <div className="grid">
            {gallery.map((p) => (
              <div key={p.id} className="gallery-item">
                <button
                  onClick={() => {
                    pick(p)
                    change('playground')
                  }}
                >
                  <img alt={p.alt} loading="lazy" src={p.preview} />
                  <span className="row">
                    <b>{p.title}</b>
                    <ArrowUpRight />
                  </span>
                </button>
                <div className="row sub">
                  <span>{p.model}</span>
                  <Source picture={p} />
                </div>
              </div>
            ))}
          </div>
        </main>
      )}
      {page === 'install' && (
        <main className="paper install">
          <Link page="playground" className="sub">
            <ArrowLeft /> Playground
          </Link>
          <h1>Bring your image into MoDiff.</h1>
          <p>Use the local app to run complete workflows, manage models and keep projects on your computer.</p>
          <div className="row controls">
            <a className="gold" href={install} rel="noreferrer" target="_blank">
              <ArrowDownToLine /> Installation guide <ExternalLink />
            </a>
            <a className="outline" href={repo} rel="noreferrer" target="_blank">
              Backend
            </a>
            <a className="outline" href={client} rel="noreferrer" target="_blank">
              Web client
            </a>
          </div>
          <div className="lesson">
            <h2>Your first workflow</h2>
            <p>
              Use the paired <code>fix-ui-ux-issues</code> candidate builds described in the guide. Start the local
              server and open the app on your own machine.
            </p>
            <ol>
              <li>
                Save your picture with <b>Download PNG</b> in Playground.
              </li>
              <li>
                In the local app, choose <b>Guide → Your first workflow → Open example</b>. The connected cards
                open in a new tab.
              </li>
              <li>
                Click the file area on <b>Media Input</b> and choose your PNG. In <b>Process Image</b>, halve the
                width and height for a smaller copy.
              </li>
              <li>
                Choose <b>Run</b> and inspect <b>Preview</b>. This resize needs a working base installation and no
                additional model weights.
              </li>
            </ol>
            <p>
              Have a browser draft? Choose <b>Export draft</b> in Studio. Open its JSON on desktop through
              <b> Workflows → Import workflow file</b>. For a PNG with a draft, use
              <b> Gallery → Import workflow package</b>. Select your source images again on Media Input before
              running. <b>Download PNG</b> adds no workflow. Imported PNGs may retain their original metadata.
              Check it before sharing.
            </p>
            <button className="outline" onClick={() => setHelp('desktop')}>
              Browser and local features <ArrowRight />
            </button>
          </div>
        </main>
      )}
      {!page && (
        <main className="paper">
          <h1>Page not found</h1>
          <Link page="playground">Open Playground</Link>
        </main>
      )}
      {expanded && (
        <Modal title={selected.title} close={closeImage} wide>
          <img className="expanded" alt={selected.alt} src={selected.src} />
          <div className="row controls">
            <Source picture={selected} />
            {saveButton}
            {openStudio}
          </div>
        </Modal>
      )}
      {help === 'feedback' ? (
        <BetaFeedback close={() => setHelp(undefined)} />
      ) : typeof help === 'object' ? (
        <QuickStart
          device={gen.device}
          title={selected.title}
          thumbnail={pictureSrc(selected, 'thumb')}
          busy={busy}
          generate={() => {
            change('playground')
            requestAnimationFrame(() => document.getElementById('prompt')?.focus())
          }}
          depth={() => {
            setHelp(undefined)
            setTool('depth')
          }}
          review={
            help.review
              ? () => {
                  setHelp(undefined)
                  inspect('export')
                }
              : undefined
          }
          close={() => setHelp(undefined)}
        />
      ) : (
        help && (
          <Modal title="MoDiff Web beta" close={() => setHelp(undefined)}>
            <div className="beta-guide">
              <div className="beta-intro">
                <img src={gallery[0].thumb} alt="" width="76" height="76" />
                <div>
                  <small>Version {BETA_VERSION}</small>
                  <strong>Start with an example or bring your own PNG.</strong>
                </div>
              </div>
              <div className="row controls">
                <button className="gold" onClick={quickStart}>
                  <Compass /> Quick start
                </button>
                <button className="outline" onClick={() => setHelp('feedback')}>
                  <MessageSquarePlus /> Beta feedback
                </button>
              </div>
              <p>
                <b>Try a tool.</b> Create images with WebGPU or try a depth map on the CPU.{' '}
                <Link page="models">Models</Link> shows device support and download sizes. Model files come from
                Hugging Face after you confirm. Your inputs stay on this device.
              </p>
              <p>
                <b>Keep your work.</b> Use one Studio tab per draft. Save images to Library or download them before
                reloading. Export your draft and keep the source PNGs separately. Clearing site data can erase
                local work.
              </p>
              <p>
                <b>Run a workflow.</b> Choose a task under Runs in browser, pick a browser model and click
                Run. Other workflows run in desktop MoDiff after export.
                {INVITE && ' No MoDiff account is needed.'}
              </p>
              <p>
                <b>Check your GPU.</b> Images, video and music need hardware WebGPU. Some Linux browsers
                cannot access AMD graphics. Keep the default graphics settings and try captioning or depth
                on the CPU if WebGPU is unavailable.
              </p>
              <div className="row beta-links">
                <Link page="install">
                  Desktop guide <ArrowRight />
                </Link>
                <a href="/notices.txt" target="_blank" rel="noreferrer">
                  Licenses <ExternalLink />
                </a>
              </div>
            </div>
          </Modal>
        )
      )}
      <Consent gen={gen} />
      <StudioRun
        frame={frame}
        active={inStudio && ready}
        gen={gen}
        busy={busy || !!gen.job || !!tool || !!action}
        onResult={(picture) => {
          library.remember(picture)
          openResult(picture, true)
        }}
      />
      {action && (
        <DraftDialog
          action={action}
          editor={editor}
          selected={selected}
          onUse={gen.setPrompt}
          onSend={send}
          close={() => setAction(undefined)}
        />
      )}
      {tool === 'upscale' && (
        <UpscaleDialog
          picture={selected}
          available={gen.device === 'ready'}
          reason={gen.reason}
          onGpuError={gen.gpuError}
          release={gen.free}
          onResult={(p) => {
            if (!inStudio) change('playground')
            newResult(p)
          }}
          close={() => setTool(undefined)}
        />
      )}
      {tool && tool !== 'upscale' && (
        <ToolDialog
          task={tool}
          picture={selected}
          prompt={gen.prompt}
          onPrompt={(value) => {
            gen.setPrompt(value)
            if (!inStudio) change('playground')
          }}
          onImage={(p) => {
            if (inStudio) setPanel(true)
            else change('playground')
            newResult(p)
          }}
          close={() => setTool(undefined)}
        />
      )}
      {manualCopy && (
        <Modal title="Copy suggested prompt" close={() => setManualCopy('')}>
          <p>Use your browser’s Copy command on the selected text. Your draft stays unchanged.</p>
          <textarea className="manual-copy" aria-label="Suggested prompt" readOnly value={manualCopy} rows={6} />
        </Modal>
      )}
      {message && (
        <div className="toast" role="status">
          {message}
          <button className="icon" aria-label="Dismiss message" onClick={() => setMessage('')}>
            <X />
          </button>
        </div>
      )}
    </div>
  )
}

const root = document.getElementById('root')!
if (allowSpaceShell()) {
  createRoot(root).render(
    <>
      <App />
      <HubAccessDialog />
    </>,
  )
} else {
  root.dataset.frameBlocked = ''
  createRoot(root).render(
    <a href="/app/" target="_blank" rel="noreferrer">
      Open MoDiff in its own tab
    </a>,
  )
}
