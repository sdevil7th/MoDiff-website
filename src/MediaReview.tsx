import { useEffect, useState } from 'react'
import { type MediaJob, mediaFormat, videoPreset, videoSummary, type WebRun } from './browserRunContract'
import { validateMedia, type MediaInput } from './media/protocol'
import { downloadFile } from './core'
import { INVITE } from './edition'

export function isEdit(task: WebRun['task']) {
  return !INVITE && (task === 'edit_image' || task === 'multi_image_reference_edit')
}

// The beta's Qwen permission is for the owner on the evaluation machines.
export function researchHost() {
  if (INVITE) return false
  return (
    ['http://127.0.0.1', 'http://localhost'].includes(location.protocol + '//' + location.hostname) ||
    location.origin === 'https://modiff-web-beta.jovialkayak512.chatgpt.site'
  )
}

export function inputs(job: WebRun) {
  if (job.task === 'multi_image_reference_edit') return job.images ?? []
  if ('image' in job && job.image) return [job.image]
  return []
}

export function sameInputs(a: WebRun, b: WebRun) {
  const first = inputs(a)
  const next = inputs(b)
  return first.length === next.length && first.every((file, i) => file === next[i])
}

export function mediaInput(job: MediaJob): MediaInput {
  const { task, seed, steps } = job
  if (job.prompt.length > 1200) throw Error('Use a prompt up to 1,200 characters.')
  if (job.task === 'text_to_audio' && job.lyrics.length > 2000)
    throw Error('Use up to 2,000 characters for lyrics.')
  if (job.task === 'text_to_video' && (job.fps !== videoPreset.fps || job.negativePrompt.length > 1200))
    throw Error('Check the clip settings and use a negative prompt up to 1,200 characters.')
  if (!INVITE && isEdit(task) && !researchHost()) throw Error('Image editing is limited to the private research evaluation.')
  const base = { task, prompt: job.prompt.trim(), seed, steps }
  const input: MediaInput =
    job.task === 'text_to_video'
      ? { ...base, width: job.width, height: job.height, frames: job.frames, negativePrompt: job.negativePrompt }
      : job.task === 'text_to_audio'
        ? { ...base, lyrics: job.lyrics, duration: job.duration }
        : {
            ...base,
            width: job.width,
            height: job.height,
            images: (job.task === 'edit_image' ? (job.image ? [job.image] : []) : (job.images ?? [])).map(
              (file) => new Blob([file], { type: file.type }),
            ),
          }
  validateMedia(input)
  return input
}

function Thumbnail({ file, index }: { file: File; index: number }) {
  const [src, setSrc] = useState('')
  useEffect(() => {
    const url = URL.createObjectURL(file)
    setSrc(url)
    return () => URL.revokeObjectURL(url)
  }, [file])
  return (
    <div>
      {src && (
        <img src={src} style={{ width: '100%', height: 90, objectFit: 'contain' }} alt={'Picture ' + index} />
      )}
      <small>Picture {index}</small>
    </div>
  )
}

export function MediaReview({
  job,
  approved,
  onApproval,
}: {
  job: Extract<WebRun, MediaJob>
  approved: boolean
  onApproval: (accepted: boolean) => void
}) {
  const edit = isEdit(job.task)
  const extra = job.task === 'text_to_video' ? job.negativePrompt : job.task === 'text_to_audio' ? job.lyrics : ''
  return (
    <>
      <div style={{ overflowY: 'auto', maxHeight: '24vh', overflowWrap: 'anywhere', whiteSpace: 'pre-wrap' }}>
        <p>{job.prompt}</p>
        {extra && (
          <p>
            <b>{job.task === 'text_to_audio' ? 'Lyrics' : 'Negative prompt'}</b>
            <br />
            {extra}
          </p>
        )}
      </div>
      <p>
        {job.task === 'text_to_video'
          ? 'MP4 · ' + videoSummary
          : job.task === 'text_to_audio'
            ? 'WAV · 5 s stereo music'
            : 'PNG · 512 × 512'}{' '}
        · Seed {job.seed} · {job.steps} steps
      </p>
      {!INVITE && edit && (
        <>
          <div style={{ display: 'flex', gap: 16 }}>
            {inputs(job).map((file, i) => (
              <Thumbnail key={i} file={file} index={i + 1} />
            ))}
          </div>
          <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
            <input
              style={{ width: 18, height: 18, flexShrink: 0 }}
              type="checkbox"
              aria-label="Research evaluation only"
              checked={approved}
              onChange={(e) => onApproval(e.target.checked)}
            />
            <span>
              I accept the{' '}
              <a
                href="https://huggingface.co/Qwen/Qwen-Image-2.1-Turbo/blob/main/LICENSE"
                target="_blank"
                rel="noreferrer"
              >
                Qwen Research License
              </a>{' '}
              for non-commercial research or evaluation only.
            </span>
          </label>
        </>
      )}
    </>
  )
}

export function MediaResult({
  file,
  job,
  detached,
  fastPreview,
  close,
}: {
  file: Blob
  job: MediaJob
  detached: boolean
  fastPreview: boolean
  close: () => void
}) {
  const [src, setSrc] = useState('')
  useEffect(() => {
    const url = URL.createObjectURL(file)
    setSrc(url)
    return () => URL.revokeObjectURL(url)
  }, [file])
  const ext = mediaFormat(job.task).ext
  const style = { width: '100%', maxHeight: '38vh', objectFit: 'contain' } as const
  return (
    <>
      {src &&
        (ext === 'mp4' ? (
          <video
            controls
            playsInline
            data-testid="media-result"
            aria-label="Generated video"
            style={style}
            src={src}
          />
        ) : ext === 'wav' ? (
          <audio controls data-testid="media-result" aria-label="Generated music" style={style} src={src} />
        ) : (
          <img data-testid="media-result" alt="Edited image" style={style} src={src} />
        ))}
      <p>
        {fastPreview && <b>Fast video preview · </b>}
        {detached ? 'Draft changed. Download before closing.' : 'Ready in Preview. Download before reloading.'}
      </p>
      <div className="row controls">
        <button className="outline" onClick={() => downloadFile(file, (fastPreview ? 'modiff-preview.' : 'modiff-result.') + ext)}>
          Download {ext.toUpperCase()}
        </button>
        <button className="gold" onClick={close}>
          Done
        </button>
      </div>
    </>
  )
}
