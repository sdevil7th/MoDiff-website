import { useState } from 'react'
import type { Draft, Editor, Destination } from './authoring'
import { preferred, problem } from './authoring'
import { downloadFile, pngFile, safeName, type Picture } from './core'
import { Modal } from './Generator'
import { ArrowRight, Download, Workflow } from 'lucide-react'
export type DraftAction = { mode: 'prompt' | 'send' | 'export'; draft: Draft; file?: Blob }

export function DraftDialog({
  action,
  editor,
  selected,
  onUse,
  onSend,
  close,
}: {
  action: DraftAction
  editor: () => Editor
  selected: Picture
  onUse: (prompt: string) => void
  onSend: (file: Blob, destination: Destination) => Promise<void>
  close: () => void
}) {
  const { mode, draft: d } = action
  const [id, setId] = useState(preferred(mode === 'prompt' ? d.prompts : d.inputs))
  const [error, setError] = useState('')
  const [allow, setAllow] = useState(false)
  const [working, setWorking] = useState(false)
  const chosen = d.prompts.find((p) => p.nodeId === id)
  const input = d.inputs.find((i) => i.nodeId === id)
  const cancel = () => {
    if (!working) close()
  }
  async function act(fn: () => void | Promise<void>) {
    setWorking(true)
    setError('')
    try {
      await fn()
      close()
    } catch (e) {
      setError(problem(e))
    } finally {
      setWorking(false)
    }
  }
  return (
    <Modal
      title={
        mode === 'send'
          ? 'Where should this image go?'
          : mode === 'export'
            ? 'Continue on desktop'
            : 'Use this Studio prompt?'
      }
      close={cancel}
    >
      <p className="draft-title">
        <Workflow />
        {d.title}
      </p>
      {mode === 'prompt' && (
        <>
          <p>
            Copy the positive prompt into Bonsai. Your workflow model, seed, negative prompt and other settings
            stay in Studio.
          </p>
          {d.prompts.length > 1 && (
            <label className="option-label">
              Prompt source
              <select value={id} onChange={(e) => setId(e.target.value)}>
                <option value="">Choose a node</option>
                {d.prompts.map((p, i) => (
                  <option key={p.nodeId} value={p.nodeId}>
                    {i + 1}. {p.label} {p.selected ? '· selected' : ''} — {p.value.slice(0, 50)}
                  </option>
                ))}
              </select>
            </label>
          )}
          {chosen && <p className="quote">{chosen.value}</p>}
          {chosen && chosen.value.length > 1200 && (
            <p role="alert">Shorten this prompt to 1,200 characters before copying it.</p>
          )}
          <div className="row controls">
            <button className="outline" onClick={cancel}>
              Cancel
            </button>
            <button
              className="gold"
              disabled={!chosen || chosen.value.length > 1200 || working}
              onClick={() =>
                void act(() => {
                  const value = editor().readPrompt(d.token, id)
                  if (value !== chosen?.value)
                    throw Error('This prompt changed. Review the current draft and try again.')
                  onUse(value)
                })
              }
            >
              Use prompt
            </button>
          </div>
        </>
      )}
      {mode === 'send' && (
        <>
          <p>
            Choose a Media Input or open a new workflow. The image stays in memory until reload. Save the PNG
            separately to keep it.
          </p>
          <div className="targets">
            {d.inputs.map((n, i) => (
              <label key={n.nodeId}>
                <input
                  type="radio"
                  name="target"
                  value={n.nodeId}
                  checked={n.nodeId === id}
                  onChange={() => setId(n.nodeId)}
                />
                <span>
                  {i + 1}. {n.label}
                  {n.selected ? ' · selected' : ''}
                  <small>{n.occupied ? 'Replace current source · Undo available' : 'Empty source'}</small>
                </span>
              </label>
            ))}
          </div>
          <div className="row controls">
            <button
              className="outline"
              disabled={working}
              onClick={() => void act(() => onSend(action.file!, { newWorkflow: true }))}
            >
              New workflow
            </button>
            <button
              className="gold"
              disabled={!input || working}
              onClick={() => void act(() => onSend(action.file!, { token: d.token, nodeId: id }))}
            >
              {input?.occupied ? 'Replace image' : 'Insert image'}
              <ArrowRight />
            </button>
          </div>
        </>
      )}
      {mode === 'export' && (
        <>
          <p>
            Download the editable workflow and open it in desktop MoDiff. Save any source PNGs separately, then
            choose them again on Media Input. Browser model choices stay in this profile. Select a desktop model
            after import.
          </p>
          <p>
            Both formats include prompts, node settings and file references. Review the draft before sharing it.
          </p>
          <button
            className="gold"
            disabled={working}
            onClick={() =>
              void act(() => {
                downloadFile(
                  new Blob([JSON.stringify(editor().exportWorkflow(d.token), null, 2)], {
                    type: 'application/json',
                  }),
                  'modiff-workflow-package.json',
                )
              })
            }
          >
            <Download />
            Download workflow
          </button>
          <div className="draft-cover">
            <img src={selected.src} alt={selected.alt} />
            <span>
              {selected.title}
              <small>This image is a cover. The draft may use a different model or prompt.</small>
            </span>
          </div>
          <label className="check-line">
            <input type="checkbox" checked={allow} onChange={(e) => setAllow(e.target.checked)} />
            Include workflow details in this PNG
          </label>
          <button
            className="outline"
            disabled={!allow || working}
            onClick={() =>
              void act(async () => {
                const png = await editor().exportPng(await pngFile(selected), d.token)
                downloadFile(png, safeName(selected.id + '-draft'))
              })
            }
          >
            <Download />
            PNG with draft
          </button>
        </>
      )}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </Modal>
  )
}
