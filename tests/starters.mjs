// Check every captured starter with the website build's isolated MoDiff client.
// This runs its real stores and package serializer. No backend or GPU is involved.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { brotliDecompressSync } from 'node:zlib'
import { createServer } from 'vite'
import snapshot from '../scripts/studio/snapshot.json' with { type: 'json' }
import { normalizeSnapshot } from '../scripts/studio/normalize.mjs'
import { verifyWebsiteRun } from './website-run.mjs'
import { isInvite } from './built-edition.mjs'

const root = resolve('.studio-build/client-' + snapshot.gallerySource + '/project')
const read = (key) =>
  JSON.parse(normalizeSnapshot(key, brotliDecompressSync(readFileSync('scripts/studio/' + key + '.json.br'))))
const tasks = read('tasks')
const catalog = read('catalog')
const { visualNodeCatalog, nodes: nodesRegistry } = read('nodes')
const saved = new Map()
globalThis.localStorage = {
  getItem: (key) => saved.get(key) ?? null,
  setItem: (key, value) => saved.set(key, value),
  removeItem: (key) => saved.delete(key),
}
globalThis.sessionStorage = globalThis.localStorage
const location = { origin: 'http://127.0.0.1:5297' }
globalThis.fetch = async () => assert.fail('Unexpected network request')
const path = '@data/images/web-sample.png'
const png = new Blob(
  [
    Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      'base64',
    ),
  ],
  { type: 'image/png' },
)
globalThis.window = {
  location,
  parent: { location },
  localStorage,
  sessionStorage,
  dispatchEvent: () => true,
  setTimeout,
  requestAnimationFrame: (cb) => setTimeout(() => cb(Date.now()), 0),
  cancelAnimationFrame: clearTimeout,
  modiffLocalTransport: {
    fetch: async (url, init) => {
      assert.equal(new URL(url, location.origin).pathname, '/file')
      assert.equal(init.method, 'POST')
      return Response.json({ path })
    },
  },
}
const server = await createServer({
  root,
  configFile: false,
  logLevel: 'silent',
  optimizeDeps: { noDiscovery: true },
  server: { middlewareMode: true, hmr: false, watch: null },
  appType: 'custom',
})
const load = (id) => server.ssrLoadModule('/src/' + id + '.ts')
try {
  const { useFlowStore: flow } = await load('stores/useFlowStore')
  const { useStudioStore: studio } = await load('stores/useStudioStore')
  const { useNodesStore: registry } = await load('stores/useNodeStore')
  const { installWebsiteAuthoringBridge } = await load('studio/websiteAuthoring')
  const { createWorkflowDraft } = await load('workflow/workflowDraft')
  const { parseOperationStarter } = await load('workflow/operationStarterRequest')
  const { parseOperationContracts } = await load('workflow/operationContracts')
  const { browserTasks, isBrowserTask } = await load('studio/browserRunContract')
  const expected = ['text_to_image', 'depth_estimation', 'image_to_text', 'text_to_video', 'text_to_audio']
  if (!isInvite) expected.push('edit_image', 'multi_image_reference_edit')
  assert.deepEqual(Object.keys(browserTasks).sort(), expected.sort(), 'Stale or mismatched Studio edition')
  const operationContracts = parseOperationContracts(
    catalog.operationContracts,
    catalog.operationContractSchemaVersion,
  )
  registry.setState({ nodesRegistry, visualNodeCatalog, operationContracts })
  studio.setState({
    activeWorkflowTabId: 'tab',
    workflowTabs: [{ id: 'tab', title: 'Trial' }],
    workflowCanvasHydrated: true,
  })
  installWebsiteAuthoringBridge()
  const editor = window.modiffAuthoring
  const guarded = []
  let inputs = 0
  assert.equal(Object.keys(tasks).length, 56)
  for (const [key, { starter }] of Object.entries(tasks)) {
    const parsed = parseOperationStarter(starter, starter.pipelineClass, key, operationContracts)
    const { graph } = createWorkflowDraft(parsed, nodesRegistry)
    flow.getState().replaceGraph(graph)
    assert(editor.ready(), key)
    assert.equal(isBrowserTask(key), expected.includes(key), key)
    await verifyWebsiteRun({ load, flow, editor, key, png, path, enabled: expected.includes(key) })
    const draft = editor.inspect()
    assert.equal(editor.exportWorkflow(draft.token).apiGraph, null, key)
    if (!draft.inputs.length) continue
    inputs++
    const previous = structuredClone(flow.getState().edges)
    const target = draft.inputs.at(-1).nodeId
    await editor.addPng(png, { token: draft.token, nodeId: target })
    const updated = editor.inspect()
    const occupied = (choices) => Object.fromEntries(choices.map((n) => [n.nodeId, n.occupied]))
    assert.deepEqual(occupied(updated.inputs), { ...occupied(draft.inputs), [target]: true }, key)
    assert.deepEqual(flow.getState().edges, previous, key)
    try {
      assert(!JSON.stringify(editor.exportWorkflow(updated.token)).includes(path), key)
    } catch (error) {
      assert.match(error.message, /temporary browser media/, key)
      guarded.push(key)
    }
    flow.getState().undo()
    assert.deepEqual(flow.getState().edges, previous, key)
    assert(!JSON.stringify(flow.getState().nodes).includes(path), key)
    assert.deepEqual(occupied(editor.inspect().inputs), occupied(draft.inputs), key)
  }
  assert.equal(inputs, 32)
  assert.deepEqual(guarded.sort(), [
    'character_animate',
    'character_replace',
    'flf2v',
    'image_to_video',
    'image_to_video_with_audio',
    'reference_to_video',
    'reference_to_video_with_audio',
  ])
  console.log(
    `Verified 56 starters, ${expected.length} browser bindings, 32 image inputs with Undo and seven guarded nested exports.`,
  )
} finally {
  await server.close()
}
