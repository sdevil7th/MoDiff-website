// Compiled only in the website archive beside the pinned client toolbar.
// Eligibility uses the same native group projection and connected-field rules
// as the authoring bridge. The message contains neither text nor image data.
import { useEffect, useState } from 'react'
import { ImagePlus, Sparkles, ScanLine } from 'lucide-react'
import { useFlowStore } from '../stores/useFlowStore'
import { useStudioStore } from '../stores/useStudioStore'
import { websiteChoices } from '../studio/websiteAuthoring'

// Browser-only transport injected by offline.js. The native socket store expects
// a WebSocket, so the offline implementation always exposes the closed state.
declare global {
  interface Window {
    readonly modiffLocalTransport: {
      fetch: typeof fetch
      OfflineSocket: new (url: string) => WebSocket
      image: (path: string) => File | undefined
    }
  }
}

function selection() {
  const editor = window.modiffAuthoring
  if (!editor?.ready()) return
  const state = useFlowStore.getState()
  const selected = state.nodes.filter((n) => n.selected)
  if (selected.length !== 1) return
  const draft = editor.inspect()
  const prompts = draft.prompts.filter((n) => n.selected)
  if (prompts.length === 1) return { type: 'modiff:prompt', token: draft.token, nodeId: prompts[0]!.nodeId }
  const inputs = draft.inputs.filter((n) => n.selected)
  if (inputs.length !== 1) return
  const { nodeId, occupied } = inputs[0]!
  return { type: occupied ? 'modiff:image' : 'modiff:insert', token: draft.token, nodeId }
}

function readImage(token: string, nodeId: string) {
  const choice = selection()
  if (choice?.type !== 'modiff:image' || choice.token !== token || choice.nodeId !== nodeId)
    throw Error('Select the current Media Input again.')
  const { sources } = websiteChoices(useFlowStore.getState().toObject())
  const values = sources.get(nodeId)?.value
  if (!Array.isArray(values) || values.length !== 1 || typeof values[0] !== 'string')
    throw Error('Select a Media Input with a single PNG.')
  const file = window.modiffLocalTransport.image(values[0])
  if (!file) throw Error('Choose the source PNG again on Media Input. Browser previews expire on reload.')
  return file
}

if (window !== window.parent && window.modiffLocalTransport)
  Object.defineProperty(window, 'modiffReadImage', { value: readImage })

export function WebsiteSelection() {
  const nodes = useFlowStore((s) => s.nodes)
  const edges = useFlowStore((s) => s.edges)
  const hydrated = useStudioStore((s) => s.workflowCanvasHydrated)
  const transition = useStudioStore((s) => s.canvasTransition)
  const [kind, setKind] = useState<string>()
  useEffect(() => {
    const id = window.setTimeout(() => {
      try {
        setKind(selection()?.type)
      } catch {
        setKind(undefined)
      }
    }, 80)
    return () => window.clearTimeout(id)
  }, [nodes, edges, hydrated, transition])
  if (!kind) return null
  const [label, Icon] =
    kind === 'modiff:prompt'
      ? (['Use prompt in browser', Sparkles] as const)
      : kind === 'modiff:insert'
        ? (['Insert browser image', ImagePlus] as const)
        : (['Open image in browser tools', ScanLine] as const)
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      className="website-node-tool"
      onClick={() => {
        try {
          const intent = selection()
          if (intent && intent.type === kind) window.parent.postMessage(intent, location.origin)
          else setKind(intent?.type)
        } catch {
          setKind(undefined)
        }
      }}
    >
      <Icon size={17} aria-hidden="true" />
      <span>{kind === 'modiff:prompt' ? 'Prompt' : kind === 'modiff:insert' ? 'Insert' : 'Tools'}</span>
    </button>
  )
}
