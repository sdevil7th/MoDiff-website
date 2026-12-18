import { useRef, useState, useSyncExternalStore } from 'react'
import { Modal } from './Generator'
import { validHubToken } from './hub-access'
import { answer, currentChallenge, onChallenge } from './hub-dialog'

export function HubAccessDialog() {
  const request = useSyncExternalStore(onChallenge, currentChallenge)
  if (!request) return null
  const cancel = () => answer(request, null)
  if (window !== window.top)
    return (
      <Modal title="Open MoDiff in its own tab" close={cancel}>
        <p>
          This model needs Hugging Face access. To keep your token private, open MoDiff directly and start the
          download there.
        </p>
        <div className="controls">
          <button className="outline" onClick={cancel}>
            Cancel
          </button>
          <a className="gold" href="/app/" target="_blank" rel="noreferrer" onClick={cancel}>
            Open MoDiff
          </a>
        </div>
      </Modal>
    )
  return <AccessPrompt key={request.timer} request={request} />
}

function AccessPrompt({ request }: { request: ReturnType<typeof currentChallenge> }) {
  const input = useRef<HTMLInputElement>(null)
  const [valid, setValid] = useState(false)
  const href =
    'https://huggingface.co/settings/tokens/new?' +
    new URLSearchParams({
      displayName: 'MoDiff',
      tokenType: 'fineGrained',
      repos: 'model:' + request.repo,
      repoPermissions: 'repo.content.read',
    })
  function close(allow = false) {
    const value = input.current?.value.trim()
    if (input.current) input.current.value = ''
    answer(request, allow && validHubToken(value) ? value : null)
  }
  return (
    <Modal title="Hugging Face model access" close={() => close()}>
      <div className="beta-guide">
        <p>
          Hugging Face restricts downloads for{' '}
          <a
            href={'https://huggingface.co/' + request.repo}
            target="_blank"
            rel="noreferrer"
            style={{ display: 'inline', overflowWrap: 'anywhere' }}
          >
            {request.repo}
          </a>
          . Request access on the model page first.
        </p>
        <p>
          Once approved,{' '}
          <a href={href} target="_blank" rel="noreferrer">
            create a fine-grained token
          </a>{' '}
          with read access only to this model. Never use a write token.
        </p>
        <label>
          Hugging Face read token
          <input
            type="password"
            className="manual-copy"
            autoComplete="off"
            placeholder="hf_…"
            maxLength={131}
            ref={input}
            onChange={(event) => setValid(validHubToken(event.target.value.trim()))}
          />
        </label>
        <p>MoDiff sends your token only to Hugging Face for this run. Model files may stay on this device.</p>
        <div className="controls">
          <button className="outline" onClick={() => close()}>
            Cancel
          </button>
          <button className="gold" disabled={!valid} onClick={() => close(true)}>
            Use for this run
          </button>
        </div>
      </div>
    </Modal>
  )
}
