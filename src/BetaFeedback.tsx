import { useRef, useState } from 'react'
import { ArrowRight, Copy, Download, LockKeyhole, Pencil } from 'lucide-react'
import { Modal } from './Generator'
import { downloadFile } from './core'
import { feedbackDraft, feedbackFields } from './feedback'
import { BETA_VERSION } from './release'
import './beta-feedback.css'

export function BetaFeedback({ close }: { close: () => void }) {
  const [topic, setTopic] = useState('Studio')
  const [notes, setNotes] = useState({ steps: '', expected: '', actual: '' })
  const [review, setReview] = useState(false)
  const [status, setStatus] = useState('')
  const preview = useRef<HTMLTextAreaElement>(null)
  const draft = feedbackDraft(BETA_VERSION, topic, notes)

  async function copy() {
    const field = preview.current
    try {
      await navigator.clipboard.writeText(draft)
      if (field === preview.current) setStatus('Draft copied.')
    } catch {
      if (!field || field !== preview.current) return
      field.focus()
      field.select()
      setStatus('Copy the selected text manually.')
    }
  }

  function save() {
    try {
      downloadFile(new Blob([draft], { type: 'text/plain;charset=utf-8' }), 'modiff-beta-feedback.txt')
      setStatus('Download requested.')
    } catch {
      setStatus('Download unavailable. Copy the draft instead.')
    }
  }

  return (
    <Modal title="Beta feedback" close={close}>
      <div className="beta-feedback">
        <p className="privacy">
          <LockKeyhole aria-hidden="true" />
          {review
            ? 'Check the text, then share it with your beta organizer yourself. Closing clears this draft.'
            : 'Nothing is sent automatically. Leave out private prompts, file paths and access keys.'}
        </p>
        {review ? (
          <>
            <label className="option-label">
              Feedback draft
              <textarea ref={preview} readOnly autoFocus spellCheck={false} rows={11} value={draft} />
            </label>
            <small role="status">{status}</small>
            <div className="controls">
              <button className="outline" onClick={() => setReview(false)}>
                <Pencil /> Edit
              </button>
              <button className="outline" onClick={save}>
                <Download /> Save TXT
              </button>
              <button className="gold" onClick={() => void copy()}>
                <Copy /> Copy draft
              </button>
            </div>
          </>
        ) : (
          <>
            <label className="option-label">
              Topic
              <select autoFocus value={topic} onChange={(event) => setTopic(event.target.value)}>
                {['Studio', 'Playground', 'Models', 'Library', 'Examples', 'Other'].map((name) => (
                  <option key={name}>{name}</option>
                ))}
              </select>
            </label>
            {feedbackFields.map(([key, title, hint]) => (
              <label className="option-label" key={key}>
                {title}
                <textarea
                  value={notes[key]}
                  placeholder={hint}
                  rows={key === 'steps' ? 3 : 2}
                  maxLength={2000}
                  autoComplete="off"
                  spellCheck={false}
                  onChange={(event) => setNotes({ ...notes, [key]: event.target.value })}
                />
              </label>
            ))}
            <div className="controls">
              <small>Fill in at least one text field.</small>
              <button
                className="gold"
                disabled={!draft}
                onClick={() => {
                  setStatus('')
                  setReview(true)
                }}
              >
                Review draft <ArrowRight />
              </button>
            </div>
          </>
        )}
      </div>
    </Modal>
  )
}
