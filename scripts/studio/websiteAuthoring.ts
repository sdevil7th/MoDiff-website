/**
 * Optional entry point for the same-origin, offline website build only.
 * The installed application's main entry does not import this module. All
 * editing happens in this frame's native store, with no execution authority.
 */
import { nanoid } from 'nanoid';
import { useFlowStore } from '../stores/useFlowStore';
import { useNodesStore } from '../stores/useNodeStore';
import { useSettingsStore } from '../stores/useSettingsStore';
import {
  captureWorkflowOperationContext,
  useStudioStore,
  workflowOperationContextIsCurrent,
} from '../stores/useStudioStore';
import { uploadBackendFile } from '../utils/backendUpload';
import { nodeDisplayLabel } from '../workflow/nodePresentation';
import type { OperationGraph } from '../workflow/operationAuthoring';
import { commitOperationGraph, operationGraphSignature } from '../workflow/operationGraphTransaction';
import {
  unpackVisualOperationGroups,
  visualOperationGroup,
  visualStageHasNestedStructure,
} from '../workflow/visualOperationGroupProjection';
import { settleExampleWorkflowCanvas } from './exampleWorkflow';
import { guideExample } from './guideExamples';
import { withEditSource } from './imageContinuation';
import { inspectWorkflowModel, validateCurrentRun } from './runReadiness';
import { workflowSnapshotFromGraph } from './workflowInference';
import {
  buildWorkflowPackage,
  embedWorkflowPackageInPngBytes,
  extractWorkflowPackageFromPngBytes,
  type ModiffWorkflowPackage,
} from './workflowPackage';

type Choice = { nodeId: string; label: string; selected: boolean };
type AuthoringDraft = {
  token: string;
  title: string;
  tabId: string;
  prompts: (Choice & { value: string })[];
  inputs: (Choice & { occupied: boolean })[];
};
type Destination = { newWorkflow: true } | { token: string; nodeId: string };

export type WebsiteAuthoring = {
  version: 1;
  ready(): boolean;
  inspect(): AuthoringDraft;
  readPrompt(token: string, nodeId: string): string;
  addPng(blob: Blob, target: Destination): Promise<void>;
  exportWorkflow(token: string): ModiffWorkflowPackage;
  exportPng(blob: Blob, token: string): Promise<Blob>;
};

declare global {
  interface Window {
    readonly modiffAuthoring?: WebsiteAuthoring;
  }
}

function choices(graph: OperationGraph) {
  const groups = new Set(
    graph.nodes
      .filter(
        (n) =>
          visualOperationGroup(n) && n.data.blockInstanceV2 && !visualStageHasNestedStructure(n.data.blockInstanceV2),
      )
      .map((n) => n.id),
  );
  const { graph: flat, members, roots } = unpackVisualOperationGroups(graph, groups);
  const selected = new Set(
    useFlowStore
      .getState()
      .nodes.filter((n) => n.selected)
      .map((n) => n.id),
  );
  const prompts: AuthoringDraft['prompts'] = [];
  const inputs: AuthoringDraft['inputs'] = [];
  const sources = new Map<string, Parameters<typeof withEditSource>[1]>();
  for (const node of flat.nodes) {
    const { id, data } = node;
    if (node.hidden || data.uiState?.disabled || data.blockInstanceV2 || data.blockProjectionOwnerId) continue;
    const root = roots.find((r) => members.get(r.id)?.includes(id));
    if (root?.hidden || root?.data.uiState?.disabled) continue;
    const inline = (key: string) => {
      const field = data.params[key];
      if (!field || field.disabled || field.hidden || field.isConnected) return false;
      return !flat.edges.some(
        (edge) =>
          edge.target === id &&
          (edge.targetHandle === key ||
            (field.fallbackFor && edge.targetHandle === field.fallbackFor) ||
            (key === 'prompt' && edge.targetHandle === 'prompt_input')),
      );
    };
    const choice = { nodeId: id, label: nodeDisplayLabel(root?.data ?? data), selected: selected.has(root?.id ?? id) };
    const prompt = data.params.prompt;
    const value = prompt?.value ?? prompt?.default;
    if (inline('prompt') && prompt?.display === 'textarea' && typeof value === 'string' && value.trim()) {
      prompts.push({ ...choice, value });
    }
    const file = data.params.file;
    if (data.module !== 'modules.Image' || data.action !== 'Load' || !inline('file') || file?.display !== 'filebrowser')
      continue;
    const current = file.value ?? file.default;
    inputs.push({ ...choice, occupied: Array.isArray(current) ? current.some(Boolean) : Boolean(current) });
    sources.set(id, { id, rootId: root?.id, value: current });
  }
  return { prompts, inputs, sources };
}

const maxBytes = 16 * 1024 * 1024;
const browserImage = /^@data\/images\/web-[\w-]+\.png$/u;
const temporary = (value: unknown) => typeof value === 'string' && browserImage.test(value);

// Never modify the active graph. A transient source must be relinked with a
// user-selected PNG on desktop. Removing one member of an ordered reference
// list could silently turn a secondary image into the primary subject.
function portablePaths(value: string[]) {
  if (!value.some(temporary)) return value;
  if (value.length !== 1)
    throw new Error('Separate the browser image from other references before sharing this workflow.');
  return [];
}

async function pngBytes(blob: Blob) {
  // Check the platform Blob brand across iframe realms without trusting arbitrary arrayBuffer methods.
  const copy = Blob.prototype.slice.call(blob, 0, maxBytes + 1);
  if (blob.type !== 'image/png' || copy.size > maxBytes || copy.size < 33) throw new Error('Use a PNG up to 16 MiB.');
  const bytes = new Uint8Array(await copy.arrayBuffer());
  const view = new DataView(bytes.buffer);
  const width = view.getUint32(16),
    height = view.getUint32(20);
  if (
    view.getUint32(0) !== 0x89504e47 ||
    view.getUint32(4) !== 0x0d0a1a0a ||
    view.getUint32(8) !== 13 ||
    view.getUint32(12) !== 0x49484452 ||
    !width ||
    !height ||
    width * height > 16777216
  )
    throw new Error('Use a valid PNG up to 16 megapixels.');
  return bytes;
}

function imageGuide() {
  const registry = useNodesStore.getState();
  if (registry.nodesRegistry['modules.Image.Load']?.params.file?.display !== 'filebrowser') return;
  const example = guideExample({ id: 'first' }, registry);
  return example?.kind === 'exercise' ? example : undefined;
}

async function openGuide(file: string) {
  const studio = useStudioStore.getState();
  const settings = useSettingsStore.getState();
  const example = imageGuide();
  if (!example) throw new Error('The image guide is unavailable. Wait for Studio to finish loading.');
  const graph = example.build();
  const [source] = choices(graph).sources.values();
  if (!source) throw new Error('No image source is available in the guide.');
  // Make the source part of the initial draft. File edits during layout would
  // cancel placement and could overwrite the fresh draft on slow devices.
  const snapshot = workflowSnapshotFromGraph(withEditSource(graph, source, file), settings.edgeType);
  snapshot.studioForm.resourceMode = studio.form.resourceMode;
  snapshot.studioGraphBinding = null;
  const workflowTabId = studio.createWorkflowTab(example.title, snapshot);
  const transition = {
    type: 'task_graph_building' as const,
    workflowTabId,
    keepLauncher: false,
    startedAt: Date.now(),
  };
  studio.setCanvasTransition(transition);
  if (window.innerWidth < 800) settings.setRightPanelOpen(false);
  try {
    await settleExampleWorkflowCanvas();
  } finally {
    const current = useStudioStore.getState();
    if (current.canvasTransition === transition) current.setCanvasTransition(null);
  }
}

function authoringBridge(): WebsiteAuthoring {
  let previous:
    { token: string; signature: string; context: ReturnType<typeof captureWorkflowOperationContext> } | undefined;
  let uploading = false;
  function settledCanvas() {
    const studio = useStudioStore.getState();
    const flow = useFlowStore.getState();
    const tab = studio.workflowTabs.find((t) => t.id === studio.activeWorkflowTabId);
    if (
      !tab ||
      !studio.workflowCanvasHydrated ||
      studio.canvasTransition ||
      flow.historyTransaction ||
      useSettingsStore.getState().runningState !== 'one_shot'
    )
      return;
    return { studio, flow, tab };
  }

  function current() {
    const canvas = settledCanvas();
    if (!canvas) throw new Error('Finish the current Studio edit and try again.');
    const { studio, flow, tab } = canvas;
    const graph = flow.toObject();
    // Opening the website panel may move the camera. Authoring is tied to
    // the tab, native form and graph, independent of viewport or selection.
    const signature = operationGraphSignature({ nodes: graph.nodes, edges: graph.edges });
    if (!previous || !workflowOperationContextIsCurrent(previous.context) || signature !== previous.signature) {
      previous = { token: nanoid(), signature, context: captureWorkflowOperationContext() };
    }
    return { ...previous, graph, tab, studio };
  }

  function reviewed(token: string) {
    const draft = current();
    if (draft.token !== token) throw new Error('The workflow changed. Review the current draft and try again.');
    return draft;
  }

  function exportWorkflow(token: string) {
    const { studio, graph } = reviewed(token);
    if (!graph.nodes.length) throw new Error('Choose a workflow before exporting.');
    // The store's toObject() supplies a detached, canonical snapshot.
    for (const node of graph.nodes) {
      for (const field of Object.values(node.data.params)) {
        if (field.display !== 'filebrowser') continue;
        if (Array.isArray(field.value)) field.value = portablePaths(field.value);
        else if (temporary(field.value)) field.value = '';
      }
    }
    const share = buildWorkflowPackage({
      form: studio.form,
      graph,
      workflowModelType: studio.graphBinding ? undefined : inspectWorkflowModel(graph)?.pipeline,
      apiGraph: null,
    });
    const form = share.metadata.studio;
    form.referenceImages = portablePaths(form.referenceImages);
    for (const key of ['maskImage', 'controlImage', 'ipAdapterImage'] as const)
      if (temporary(form[key])) form[key] = '';
    // A remaining reference in a nested definition, control or unknown slot
    // cannot be removed safely without changing its semantics.
    if (/@data\/images\/web-[\w-]+\.png|blob:https?:\/\//u.test(JSON.stringify(share)))
      throw new Error('Remove temporary browser media from nested or unsupported fields before sharing.');
    return share;
  }

  return {
    version: 1,
    ready() {
      return Boolean(settledCanvas() && imageGuide());
    },
    inspect() {
      const { graph, token, tab } = current();
      const { prompts, inputs } = choices(graph);
      return { token, tabId: tab.id, title: tab.title, prompts, inputs };
    },
    readPrompt(token, nodeId) {
      const found = choices(reviewed(token).graph).prompts.find((p) => p.nodeId === nodeId);
      if (!found) throw new Error('Choose a populated, unconnected prompt on the current canvas.');
      return found.value;
    },
    async addPng(blob, target) {
      if (uploading) throw new Error('Wait for the previous image to finish.');
      const fresh = 'newWorkflow' in target;
      if (fresh && (target.newWorkflow !== true || 'nodeId' in target || 'token' in target))
        throw new Error('Choose a new workflow or an existing Media Input.');
      const draft = fresh ? current() : reviewed(target.token);
      if (fresh && !imageGuide()) throw new Error('The image guide is unavailable. Wait for Studio to finish loading.');
      const nodeId = fresh ? null : target.nodeId;
      if (!fresh && (typeof nodeId !== 'string' || !choices(draft.graph).sources.has(nodeId)))
        throw new Error('Choose an editable Media Input.');
      function reviewDelivery() {
        if (!fresh) return reviewed(draft.token);
        // A fresh guide never writes to the old form. Catalog discovery can
        // refresh that form while the PNG is copied, even on an empty canvas.
        const live = current();
        if (
          !workflowOperationContextIsCurrent(draft.context, { includeForm: false }) ||
          live.signature !== draft.signature
        )
          throw new Error('The workflow changed. Review the current draft and try again.');
        return live;
      }
      uploading = true;
      try {
        const file = new File([await pngBytes(blob)], 'playground.png', { type: 'image/png' });
        reviewDelivery();
        const [path] = await uploadBackendFile(file, 'images');
        if (!path || !browserImage.test(path)) throw new Error('Studio could not store this PNG.');
        const live = reviewDelivery();
        if (nodeId === null) await openGuide(path);
        else {
          const source = choices(live.graph).sources.get(nodeId);
          if (!source) throw new Error('The selected Media Input is no longer available.');
          commitOperationGraph(
            withEditSource(live.graph, source, path),
            live.context,
            operationGraphSignature(live.graph),
            'Use PNG on Media Input',
            { preserveSelection: true },
          );
          validateCurrentRun({ isConnected: false, showDialog: false });
        }
      } finally {
        uploading = false;
      }
    },
    exportWorkflow,
    async exportPng(blob, token) {
      const bytes = await pngBytes(blob);
      if (extractWorkflowPackageFromPngBytes(bytes) !== null)
        throw new Error('This PNG already contains a workflow. Choose a plain PNG.');
      const result = embedWorkflowPackageInPngBytes(bytes, exportWorkflow(token));
      return new Blob([result], { type: 'image/png' });
    },
  };
}

export function installWebsiteAuthoringBridge() {
  if (window === window.parent || window.modiffAuthoring) return;
  try {
    if (window.parent.location.origin !== window.location.origin || window.location.origin === 'null') return;
  } catch {
    return;
  }
  Object.defineProperty(window, 'modiffAuthoring', { value: Object.freeze(authoringBridge()) });
}
