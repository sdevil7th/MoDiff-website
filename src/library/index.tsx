import { useEffect, useRef, useState } from 'react'
import {
  Bookmark,
  BookmarkCheck,
  Download,
  ImagePlus,
  Images,
  PenLine,
  Search,
  Trash2,
  Workflow,
} from 'lucide-react'
import type { Picture } from '../core'
import { downloadFile, paths, safeName } from '../core'
import { Modal } from '../Generator'
import type { Entry } from './storage'
import { entries, pngSize, preference, save, storageFailure, update } from './storage'
import './library.css'

export { EditImage } from './EditImage'

function wantsCopies() {
  try {
    return localStorage.getItem(preference) === 'yes'
  } catch {
    return false
  }
}

export function useLibrary() {
  const [auto, setAuto] = useState(wantsCopies)
  const [error, setError] = useState('')
  const [revision, setRevision] = useState(0)
  const refresh = () => {
    setError('')
    setRevision((value) => value + 1)
  }
  useEffect(() => {
    function changed(event: StorageEvent) {
      if (event.key === preference || !event.key) setAuto(wantsCopies())
    }
    window.addEventListener('storage', changed)
    return () => window.removeEventListener('storage', changed)
  }, [])
  function toggle(enabled: boolean) {
    try {
      if (enabled) localStorage.setItem(preference, 'yes')
      else localStorage.removeItem(preference)
      setAuto(enabled)
      setError('')
    } catch (e) {
      setError(storageFailure(e))
    }
  }
  function remember(picture: Picture) {
    // Check at completion, including a switch-off made in another open tab.
    if (!wantsCopies()) return
    save(picture).then(refresh, (reason) => setError(storageFailure(reason)))
  }
  return { auto, toggle, error, remember, revision, refresh }
}

type State = ReturnType<typeof useLibrary>

function Details({
  title,
  prompt,
  original,
  close,
  submit,
  create = false,
}: {
  title: string
  prompt: string
  original: string
  close: () => void
  submit: (title: string, prompt: string) => Promise<void>
  create?: boolean
}) {
  const [name, setName] = useState(title)
  const [draft, setDraft] = useState(prompt)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const cancel = () => {
    if (!busy) close()
  }
  return (
    <Modal title={create ? 'Save to Library' : 'Edit saved details'} close={cancel}>
      <form
        className="lib-details"
        onSubmit={async (event) => {
          event.preventDefault()
          if (busy || !name.trim()) return
          setBusy(true)
          try {
            await submit(name.trim(), draft)
            close()
          } catch (reason) {
            setBusy(false)
            setError(storageFailure(reason))
          }
        }}
      >
        {create && (
          <p>
            Save the PNG, prompt and available seed in this browser. Anyone using this browser profile can view
            them.
          </p>
        )}
        <label>
          Title
          <input
            autoComplete="off"
            maxLength={80}
            required
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <label>
          Prompt for reuse
          <textarea rows={4} maxLength={1200} value={draft} onChange={(event) => setDraft(event.target.value)} />
        </label>
        <small>Changing the draft keeps the image and original prompt intact.</small>
        {draft !== original && (
          <button className="lib-revert" type="button" onClick={() => setDraft(original)}>
            Restore original prompt
          </button>
        )}
        {error && <p role="alert">{error}</p>}
        <div className="controls">
          <button className="outline" type="button" disabled={busy} onClick={cancel}>
            Cancel
          </button>
          <button className="gold" type="submit" disabled={busy || !name.trim()}>
            {busy ? 'Saving…' : create ? 'Save image' : 'Save changes'}
          </button>
        </div>
      </form>
    </Modal>
  )
}

export function SaveToLibrary({
  library,
  picture,
  prompt,
  disabled,
}: {
  library: State
  picture: Picture
  prompt?: string
  disabled?: boolean
}) {
  // A new result can complete while this dialog is open. Save the image that
  // the user chose and keep the draft bound to it.
  const [open, setOpen] = useState<Picture>()
  const [saved, setSaved] = useState('')
  const name = saved === picture.id ? 'Saved · Save another copy' : 'Save to Library'
  return (
    <>
      <button className="icon" title={name} aria-label={name} disabled={disabled} onClick={() => setOpen(picture)}>
        {saved === picture.id ? <BookmarkCheck className="lib-active" /> : <Bookmark />}
      </button>
      {open && (
        <Details
          title={open.title}
          prompt={prompt ?? open.prompt}
          original={open.prompt}
          create
          close={() => setOpen(undefined)}
          submit={async (title, draft) => {
            await save(open, title, draft)
            setSaved(open.id)
            library.refresh()
          }}
        />
      )}
    </>
  )
}

function Thumbnail({ item }: { item: Entry }) {
  const ref = useRef<HTMLImageElement>(null)
  useEffect(() => {
    const src = URL.createObjectURL(item.blob)
    if (ref.current) ref.current.src = src
    return () => URL.revokeObjectURL(src)
  }, [item.blob])
  return <img ref={ref} loading="lazy" decoding="async" alt={item.title} />
}

type Open = (picture: Picture) => void
export function OpenImage({
  onOpen,
  labelled = false,
  disabled = false,
}: {
  onOpen: Open
  labelled?: boolean
  disabled?: boolean
}) {
  const input = useRef<HTMLInputElement>(null)
  const [opening, setOpening] = useState(false)
  const [failed, setFailed] = useState(false)
  async function open(file: File) {
    setOpening(true)
    try {
      // Read pixels only. A PNG with embedded workflow data never starts an import.
      const blob = file.slice(0, file.size, file.type)
      const size = await pngSize(blob)
      if (!size) throw Error()
      const image = await createImageBitmap(blob)
      const matches = image.width === size.width && image.height === size.height
      image.close()
      if (!matches) throw Error()
      if (!input.current) return
      onOpen({
        id: crypto.randomUUID(),
        ...size,
        blob,
        src: URL.createObjectURL(blob),
        title: 'Imported image',
        alt: 'Imported PNG',
        model: 'Local PNG',
        prompt: '',
      })
    } catch {
      setFailed(true)
    } finally {
      setOpening(false)
    }
  }
  return (
    <>
      <input
        hidden
        type="file"
        accept="image/png,.png"
        ref={input}
        onChange={(event) => {
          const file = event.currentTarget.files?.[0]
          event.currentTarget.value = ''
          if (file) void open(file)
        }}
      />
      <button
        className={labelled ? 'outline' : 'icon'}
        title="Open PNG"
        aria-label="Open PNG"
        disabled={disabled || opening}
        onClick={() => input.current?.click()}
      >
        <ImagePlus />
        {labelled && 'Open PNG'}
      </button>
      {failed && (
        <Modal title="Could not open image" close={() => setFailed(false)}>
          <p>Choose a PNG up to 16 MiB and 16 megapixels with no side longer than 8192 pixels.</p>
          <div className="controls">
            <button className="gold" onClick={() => setFailed(false)}>
              Dismiss
            </button>
          </div>
        </Modal>
      )}
    </>
  )
}
function restorePicture(item: Entry, preview: boolean): Picture {
  const { title, prompt, model, seed, width, height, credit, blob } = item
  return {
    id: crypto.randomUUID(),
    title,
    prompt,
    model,
    seed,
    width,
    height,
    credit,
    blob,
    alt: title,
    src: preview ? URL.createObjectURL(blob) : '',
  }
}

export function Library({ library, onOpen, onStudio }: { library: State; onOpen: Open; onStudio: Open }) {
  const [data, setData] = useState<Awaited<ReturnType<typeof entries>>>()
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
  const [editing, setEditing] = useState<Entry>()
  const [removing, setRemoving] = useState<Entry>()
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let active = true
    entries().then(
      (records) => {
        if (active) {
          setData(records)
          setError('')
        }
      },
      (reason) => {
        if (active) setError(storageFailure(reason))
      },
    )
    return () => {
      active = false
    }
  }, [library.revision])
  const items = (data?.items ?? []).filter((item) =>
    [item.title, item.prompt, item.model, item.seed].join(' ').toLowerCase().includes(query.trim().toLowerCase()),
  )
  return (
    <main className="paper lib">
      <div className="row lib-head">
        <h1>Library</h1>
        <div className="controls">
          <OpenImage onOpen={onOpen} labelled />
          <label className="lib-auto">
            <input type="checkbox" checked={library.auto} onChange={(e) => library.toggle(e.target.checked)} />
            Auto-save new results
          </label>
        </div>
      </div>
      <p>
        Saved PNGs, prompts and seeds stay in this browser profile. Clearing site data removes them. Download
        important images to keep a copy.
      </p>
      {(library.error || error) && (
        <div role="alert">
          {error || library.error}{' '}
          <button className="outline compact" onClick={library.refresh}>
            Refresh
          </button>
        </div>
      )}
      {!!data?.skipped && <div role="status">Some files could not be opened.</div>}
      {!data && !error && <span role="status">Opening Library…</span>}
      {data && !data.items.length && (
        <div className="lib-empty">
          <Images />
          <h2>Keep your favorite images here</h2>
          <p>
            In Playground, choose <Bookmark /> <b>Save to Library</b> or enable auto-save for future results.
          </p>
          <a className="gold" href={paths.playground} data-page="playground">
            Open Playground
          </a>
        </div>
      )}
      {!!data?.items.length && (
        <>
          <div className="row lib-search">
            <label>
              <Search />
              <input
                aria-label="Search saved images"
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search images or prompts"
              />
            </label>
            <small role="status">
              {items.length} {items.length === 1 ? 'image' : 'images'}
            </small>
          </div>
          {!items.length && <p>No saved images match your search.</p>}
          <section aria-label="Saved images" className="lib-grid">
            {items.map((item) => (
              <article key={item.id}>
                <button
                  className="lib-thumbnail"
                  aria-label={'Open ' + item.title + ' in Playground'}
                  onClick={() => onOpen(restorePicture(item, true))}
                >
                  <Thumbnail item={item} />
                </button>
                <div className="lib-meta">
                  <div className="row">
                    <h2 title={item.title}>{item.title}</h2>
                    <button
                      className="icon"
                      aria-label="Edit saved details"
                      title="Edit saved details"
                      onClick={() => setEditing(item)}
                    >
                      <PenLine />
                    </button>
                  </div>
                  <small>
                    {item.model} · {item.width} × {item.height}
                    {item.seed !== undefined && ' · Seed ' + item.seed}
                  </small>
                  {item.credit && <small>{item.credit}</small>}
                  <p>{item.prompt || 'No prompt'}</p>
                  <div className="lib-actions">
                    <button className="outline compact" onClick={() => onStudio(restorePicture(item, false))}>
                      <Workflow />
                      Use in Studio
                    </button>
                    <button
                      className="icon"
                      aria-label="Download PNG"
                      title="Download PNG"
                      onClick={() => downloadFile(item.blob, safeName(item.id))}
                    >
                      <Download />
                    </button>
                    <button
                      className="icon"
                      aria-label="Remove from Library"
                      title="Remove from Library"
                      onClick={() => setRemoving(item)}
                    >
                      <Trash2 />
                    </button>
                  </div>
                </div>
              </article>
            ))}
          </section>
        </>
      )}
      {editing && (
        <Details
          title={editing.title}
          prompt={editing.prompt}
          original={editing.originalPrompt}
          close={() => {
            setEditing(undefined)
            library.refresh()
          }}
          submit={async (title, prompt) => {
            await update(editing, { title, prompt })
          }}
        />
      )}
      {removing && (
        <Modal
          title="Remove this image?"
          close={() => {
            if (!busy) setRemoving(undefined)
          }}
        >
          <p className="lib-confirm">
            Delete “{removing.title}” and its prompts from this browser. Downloaded copies and open workflows will
            remain.
          </p>
          <div className="controls">
            <button className="outline" disabled={busy} onClick={() => setRemoving(undefined)}>
              Cancel
            </button>
            <button
              className="gold"
              disabled={busy}
              onClick={async () => {
                setBusy(true)
                try {
                  await update(removing, null)
                  library.refresh()
                } catch (reason) {
                  setError(storageFailure(reason))
                } finally {
                  setBusy(false)
                  setRemoving(undefined)
                }
              }}
            >
              Delete image
            </button>
          </div>
        </Modal>
      )}
    </main>
  )
}
