import { ArrowRight, Download, FileDown, Images, MonitorCheck, Sparkles, Workflow } from 'lucide-react'
import { ASSIST_MODELS } from './assist/protocol'
import { MODEL } from './generation/protocol'
import { byteSize, paths } from './core'
import { Modal } from './Generator'
import './quick-start.css'

type Props = {
  device: 'ready' | 'unavailable' | 'checking'
  title: string
  thumbnail: string
  busy: boolean
  depth: () => void
  generate: () => void
  review?: () => void
  close: () => void
}

export function QuickStart({ device, title, thumbnail, busy, depth, generate, review, close }: Props) {
  const cpu = typeof Worker === 'function' && typeof WebAssembly === 'object'
  return (
    <Modal title="Quick start" close={close}>
      <div className="start-guide">
        <p>Images and prompts stay on this device. You choose when to download each model from Hugging Face.</p>
        <div className="start-options">
          {device === 'ready' && (
            <button disabled={busy} onClick={generate}>
              <Sparkles />
              <span>
                <b>Create an image</b>
                <small>Edit a prompt in Playground · WebGPU · {byteSize(MODEL.sizeBytes)}</small>
              </span>
              <ArrowRight />
            </button>
          )}
          {cpu && (
            <button disabled={busy} onClick={depth}>
              <img src={thumbnail} alt="" />
              <span>
                <b>Try a depth map</b>
                <small>
                  <span className="start-image-name">{title}</span> · CPU ·{' '}
                  {byteSize(ASSIST_MODELS.depth.sizeBytes)}
                </small>
              </span>
              <ArrowRight />
            </button>
          )}
          <a href={paths.examples} data-page="examples">
            <Images />
            <span>
              <b>Explore examples</b>
              <small>Choose a picture and its prompt. No GPU needed.</small>
            </span>
            <ArrowRight />
          </a>
          {(device !== 'ready' || !cpu) && (
            <a href={paths.models} data-page="models">
              <MonitorCheck />
              <span>
                <b>Check device support</b>
                <small>
                  {device === 'unavailable'
                    ? 'WebGPU unavailable. You can still edit workflows.'
                    : device === 'checking'
                      ? 'Checking WebGPU availability…'
                      : 'CPU tools need WebAssembly and workers.'}
                </small>
              </span>
              <ArrowRight />
            </a>
          )}
          {review ? (
            <button disabled={busy} onClick={review}>
              <FileDown />
              <span>
                <b>Export a Studio draft</b>
                <small>Review your open workflow. Import the JSON on desktop to run it.</small>
              </span>
              <ArrowRight />
            </button>
          ) : (
            <a href={paths.studio} data-page="studio">
              <Workflow />
              <span>
                <b>Build a workflow</b>
                <small>
                  Choose Runs in browser, pick a task and select a model. Click Run to review before downloading.
                </small>
              </span>
              <ArrowRight />
            </a>
          )}
        </div>
        <a className="start-guide-link" href={paths.install} data-page="install">
          <Download /> Desktop installation and import guide
        </a>
      </div>
    </Modal>
  )
}
