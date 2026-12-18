/**
 * Website-only extraction of inputs for fixed browser tools. This reads the
 * native authoring projection, never compiles a graph or chooses a model. The
 * website keeps model choices separate from the portable desktop workflow.
 */
import { useFlowStore, type CustomNodeType } from '../stores/useFlowStore';
import { captureWorkflowOperationContext } from '../stores/useStudioStore';
import { commitOperationGraph, operationGraphSignature } from '../workflow/operationGraphTransaction';
import {
  unpackVisualOperationGroups,
  visualOperationGroup,
  visualStageHasNestedStructure,
} from '../workflow/visualOperationGroupProjection';
import { setBlockFieldValuesV1 } from './blockContainerEditingV1';
import { isBrowserTask, videoPreset } from './browserRunContract';
import { INVITE } from './edition';

type Stage = {
  group: ReturnType<typeof visualOperationGroup>;
  module?: 'modules.Audio' | 'modules.Video';
  operation?: string;
  fixed: Record<string, unknown>;
  editable?: string[];
};
const emptyRepo = { source: 'hub', value: '' };
const preview = { device: 'cpu:0', export: '0' };
const textPipeline = 'QwenImageModularPipeline';
const depthPipeline = 'AutoModelForDepthEstimation';
const captionPipeline = 'AutoModelForImageTextToText';

// Pinned starter defaults are independent of imported values and defaults.
// Any changed desktop-only control must disqualify the shortcut.
const textStages: Record<string, Stage> = {
  ModelsLoader: {
    group: 'setup',
    operation: 'diffusion.load_models',
    fixed: {
      model_type: textPipeline, repo_id: emptyRepo, reviewed_variant: '', dtype: 'bfloat16',
      device: 'cpu:0', attention_backend: 'inherit', vae_slicing: null, vae_tiling: null,
      inpaint_compatibility: 'native', trust_remote_code: false, revision: '', workflow_id: 'text2image',
      modiff_pipeline_identity: null, refresh_pipeline_identity_button: false, auto_offload: true,
      offload_mode: 'model_cpu', weight_loading_mode: 'cpu', weight_format: 'native',
    },
  },
  Guider: {
    group: 'inputs',
    operation: 'diffusion.guidance',
    fixed: {
      model_type: textPipeline, guider: 'ClassifierFreeGuidance', guidance_scale: 4,
      guidance_rescale: 0, use_original_formulation: false, enabled: true, start: 0, stop: 1,
    },
  },
  EncodePrompt: {
    group: 'inputs',
    operation: 'diffusion.encode_prompt',
    fixed: { negative_prompt: '', max_sequence_length: 1024 },
    editable: ['prompt'],
  },
  Denoise: {
    group: 'generate',
    operation: 'diffusion.denoise',
    fixed: { guidance_scale: 4.5, strength: 0.5 },
    editable: ['width', 'height', 'seed', 'num_inference_steps'],
  },
  DecodeLatents: { group: 'generate', operation: 'diffusion.decode_latents', fixed: {} },
  Preview: { group: 'output', fixed: preview },
};
const depthStages: Record<string, Stage> = {
  LoadDepthEstimationModel: {
    group: 'setup',
    operation: 'diffusion.load_models',
    fixed: {
      pipeline_class: depthPipeline, execution_profile_id: '', model_id: emptyRepo,
      revision: '', dtype: 'float32', device: 'cpu:0',
    },
  },
  PredictDepth: {
    group: null,
    operation: 'diffusion.predict_map',
    fixed: { processing_resolution: 0, match_input_resolution: true, depth_convention: 'model_default' },
  },
  Load: { group: null, fixed: { alpha_channel: 'ignore' }, editable: ['file'] },
  Preview: { group: null, fixed: preview },
};
const captionStages: Record<string, Stage> = {
  LoadImageTextToTextModel: {
    group: 'setup',
    operation: 'model.load',
    fixed: {
      pipeline_class: captionPipeline, model_id: emptyRepo, revision: '', dtype: 'float32',
      device: 'cpu:0', quantization_mode: 'none',
    },
  },
  GenerateImageVideoText: {
    group: null,
    operation: 'image.caption',
    fixed: {
      operation: 'standard', max_input_tokens: 32768, max_image_pixels: 16777216,
      enhancement_max_new_tokens: 3584, layout_conditioning: null, use_chat_template: true,
      min_new_tokens: 0, do_sample: false, temperature: 1, top_p: 1, top_k: 50,
      num_beams: 1, repetition_penalty: 1,
    },
    editable: ['prompt', 'max_new_tokens'],
  },
  Load: depthStages.Load!,
};

const textWires = [
  'ModelsLoader.text_encoders EncodePrompt.text_encoders diffusers_auto_models',
  'ModelsLoader.scheduler Denoise.scheduler diffusers_auto_model',
  'ModelsLoader.unet_out Denoise.unet diffusers_auto_model',
  'ModelsLoader.vae_out DecodeLatents.vae diffusers_auto_model',
  'EncodePrompt.embeddings Denoise.embeddings embeddings',
  'Guider.guider_out Denoise.guider custom_guider',
  'DecodeLatents.images Preview.image image',
  'Guider.guider_out EncodePrompt.guider custom_guider',
  'Denoise.latents DecodeLatents.latents latents',
  'Denoise.route_state_out DecodeLatents.route_state_in modular_route_state',
];
const depthWires = [
  'LoadDepthEstimationModel.pipeline PredictDepth.pipeline transformers_depth_estimation',
  'Load.image PredictDepth.image image',
  'PredictDepth.preview_images Preview.image image',
];
const captionWires = [
  'LoadImageTextToTextModel.model GenerateImageVideoText.model transformers_image_text_to_text',
  'Load.image GenerateImageVideoText.images image',
];

const videoPipeline = 'HeliosModularPipeline';
const audioPipeline = 'MiniMaxMusic3ModularPipeline';
const editPipeline = 'QwenImageEditModularPipeline';
const referencePipeline = 'QwenImageEditPlusModularPipeline';

function loader(model_type: string, workflow_id: string): Stage {
  return { ...textStages.ModelsLoader!, fixed: { ...textStages.ModelsLoader!.fixed, model_type, workflow_id } };
}

// These describe the pinned *authoring* starters, not the on-device models.
// Never send Helios or MiniMax options to a different browser pipeline.
const videoStages: Record<string, Stage> = {
  ModelsLoader: loader(videoPipeline, 'text2video'),
  WorkflowTextEncode: {
    group: 'inputs',
    operation: 'diffusion.encode_prompt',
    fixed: {
      pipeline_class: videoPipeline, workflow_id: 'text2video', block_path: 'text_encoder', max_sequence_length: 512,
    },
    editable: ['prompt', 'negative_prompt'],
  },
  WorkflowVideoDenoise: {
    group: 'generate',
    operation: 'diffusion.denoise',
    fixed: {
      pipeline_class: videoPipeline, workflow_id: 'text2video', block_path: 'denoise',
      // A short browser clip would be invalid as a desktop Helios recipe.
      width: 640, height: 384, num_frames: 132,
      num_latent_frames_per_chunk: 9, history_size_long: 16, history_size_mid: 2, history_size_short: 1,
      keep_first_frame: true, pyramid_stage_1_steps: 10, pyramid_stage_2_steps: 10, pyramid_stage_3_steps: 10,
      guidance_scale: 5, image_noise_sigma_min: 0.111, image_noise_sigma_max: 0.135,
      video_noise_sigma_min: 0.111, video_noise_sigma_max: 0.135, is_amplify_first_chunk: true,
    },
    editable: ['seed', 'num_inference_steps'],
  },
  WorkflowDecodeVideo: {
    group: 'generate',
    operation: 'diffusion.decode_latents',
    fixed: { pipeline_class: videoPipeline, workflow_id: 'text2video', block_path: 'decode' },
  },
  ExportAsset: { group: 'output', module: 'modules.Video', fixed: { fps: 16, quality: 8, pin: false } },
};
const audioStages: Record<string, Stage> = {
  ModelsLoader: loader(audioPipeline, 'default'),
  WorkflowSemanticGeneration: {
    group: null,
    operation: 'diffusion.generate_semantics',
    fixed: { pipeline_class: audioPipeline, workflow_id: 'default', block_path: 'semantic_generator' },
    editable: ['prompt', 'lyrics', 'audio_duration', 'seed'],
  },
  WorkflowDenoise: {
    group: 'generate',
    operation: 'diffusion.denoise',
    fixed: { pipeline_class: audioPipeline, workflow_id: 'default', block_path: 'denoise' },
    editable: ['num_inference_steps'],
  },
  WorkflowDecodeAudio: {
    group: 'generate',
    operation: 'diffusion.decode_latents',
    fixed: { pipeline_class: audioPipeline, workflow_id: 'default', block_path: 'decode' },
  },
  Preview: { group: null, module: 'modules.Audio', fixed: {} },
};
function editStages(multiple: boolean): Record<string, Stage> {
  const model_type = multiple ? referencePipeline : editPipeline;
  return {
    ModelsLoader: loader(model_type, multiple ? 'default' : 'image_conditioned'),
    Load: depthStages.Load!,
    Guider: { ...textStages.Guider!, fixed: { ...textStages.Guider!.fixed, model_type } },
    EncodePrompt: { ...textStages.EncodePrompt!, fixed: { negative_prompt: '' } },
    ImageEncode: {
      group: 'inputs',
      operation: 'diffusion.encode_image',
      fixed: multiple ? { seed: 0 } : { seed: 0, padding_mask_crop: null, inpaint_compatibility: 'native' },
    },
    Denoise: {
      group: 'generate',
      operation: 'diffusion.denoise',
      fixed: multiple ? { guidance_scale: 4 } : { guidance_scale: 4, strength: 0.5 },
      editable: multiple ? ['seed', 'num_inference_steps'] : ['seed', 'num_inference_steps', 'width', 'height'],
    },
    DecodeLatents: textStages.DecodeLatents!,
    Preview: textStages.Preview!,
  };
}
const editWires = [
  ...textWires,
  'ModelsLoader.vae_out ImageEncode.vae diffusers_auto_model',
  'ImageEncode.image_latents Denoise.image_latents latents',
  'ImageEncode.route_state_out Denoise.route_state_in modular_route_state',
  'Load.image EncodePrompt.image image',
  'Load.image ImageEncode.image image',
];
function stateWires(first: string, denoise: string, decode: string, output: string) {
  return [
    ...[first, denoise, decode].map((action) =>
      'ModelsLoader.pipeline_components ' + action + '.pipeline_components diffusers_modular_pipeline_components'),
    first + '.state_out ' + denoise + '.state_in modular_workflow_state',
    denoise + '.state_out ' + decode + '.state_in modular_workflow_state',
    decode + '.' + output,
  ];
}

const starters = {
  text_to_image: {
    count: 4, edges: 7, pipeline: textPipeline, workflowId: 'text2image', stages: textStages, wires: textWires,
  },
  depth_estimation: {
    count: 4, edges: 3, pipeline: depthPipeline, workflowId: null, stages: depthStages, wires: depthWires,
  },
  image_to_text: {
    count: 3, edges: 2, pipeline: captionPipeline, workflowId: null, stages: captionStages, wires: captionWires,
  },
  text_to_video: {
    count: 4, edges: 4, pipeline: videoPipeline, workflowId: 'text2video', stages: videoStages,
    wires: stateWires('WorkflowTextEncode', 'WorkflowVideoDenoise', 'WorkflowDecodeVideo', 'video ExportAsset.video video'),
  },
  text_to_audio: {
    count: 4, edges: 4, pipeline: audioPipeline, workflowId: 'default', stages: audioStages,
    wires: stateWires('WorkflowSemanticGeneration', 'WorkflowDenoise', 'WorkflowDecodeAudio', 'audio Preview.audio audio'),
  },
  ...(INVITE ? {} : {
    edit_image: {
      count: 5, edges: 11, pipeline: editPipeline, workflowId: 'image_conditioned', stages: editStages(false), wires: editWires,
    },
    multi_image_reference_edit: {
      count: 5, edges: 11, pipeline: referencePipeline, workflowId: 'default', stages: editStages(true), wires: editWires,
    },
  }),
};

function check(valid: unknown, message = 'Browser Run needs the original browser-compatible starter and its connections.'): asserts valid {
  if (!valid) throw new Error(message + ' Restore the starter or run on desktop.');
}

function value(node: CustomNodeType, key: string): unknown {
  const field = node.data.params[key];
  check(field);
  return field.value === undefined ? field.default : field.value;
}

function integer(node: CustomNodeType, key: string) {
  const raw = value(node, key);
  const number = typeof raw === 'string' && /^\d+$/u.test(raw) ? Number(raw) : raw;
  check(typeof number === 'number' && Number.isSafeInteger(number), 'Check the ' + key + ' value.');
  return number;
}

function inspectStarter() {
  const draft = window.modiffAuthoring?.inspect();
  check(draft, 'Studio is still loading.');
  const flow = useFlowStore.getState();
  // Native serialization drops transient disabled flags on visual Block roots.
  check(!flow.nodes.some((node) => node.data.uiState?.disabled), 'Enable every starter stage before Run.');
  const graph = flow.toObject();
  const caption = graph.nodes.some((node) => node.data.action === 'GenerateImageVideoText');
  // Older caption drafts have no typed media source. Never attach one implicitly on reopen.
  if (caption && !graph.nodes.some((node) => node.data.action === 'Load')) {
    throw new Error('Start a new Image to text workflow to add a browser PNG input.');
  }
  check(graph.nodes.length >= 3 && graph.nodes.length <= 5 && graph.edges.length <= 11);
  check(new Set(graph.nodes.map((n) => n.id)).size === graph.nodes.length);
  for (const node of graph.nodes) {
    const block = node.data.blockInstanceV2;
    check(!node.hidden && !node.data.uiState?.disabled && !node.data.blockProjectionOwnerId);
    if (!block) continue;
    check(node.data.module === 'MoDiff' && node.data.action === 'BlockV2');
    check(visualOperationGroup(node) && !visualStageHasNestedStructure(block));
    check(!block.presentation.stageEditorOpen && !block.presentation.removedControlBindings?.length);
    check(['unchanged', 'parameters_changed'].includes(block.customization.state));
    check(block.effectiveGraph.nodes.length <= 3 && block.effectiveGraph.edges.length <= 2);
    check(!block.effectiveInterface.controls.some((c) => c.mirrorBindings?.length || c.sealed));
  }

  const { graph: flat, roots, members } = unpackVisualOperationGroups(graph);
  // The task selects a candidate only. Every stage, port and wire is checked below.
  const task = flat.nodes.find((n) => n.data.operationAuthoring)?.data.operationAuthoring?.operation.task;
  // Check the edition again for imported graphs and restored authoring state.
  // Neither a saved choice nor a model inventory grants browser execution.
  check(isBrowserTask(task));
  const starter = starters[task];
  check(starter);
  const { count, edges, pipeline, workflowId, stages, wires } = starter;
  check(graph.nodes.length === count && graph.edges.length === edges);
  const byId = new Map<string, string>();
  const nodes = new Map<string, CustomNodeType>();
  const rootIds = new Map<string, string>();
  check(flat.nodes.length === Object.keys(stages).length);
  for (const node of flat.nodes) {
    const { action, module, operationAuthoring } = node.data;
    check(!node.hidden && !node.data.uiState?.disabled && !node.data.blockInstanceV2);
    const stage = stages[action];
    check(stage && Object.prototype.hasOwnProperty.call(stages, action) && !nodes.has(action));
    const root = roots.find((r) => members.get(r.id)?.includes(node.id));
    check((root ? visualOperationGroup(root) : null) === stage.group);
    const op = operationAuthoring?.operation;
    if (stage.operation) {
      check(module === (workflowId ? 'modules.ModularDiffusers' : 'modules.HuggingFaceTransformers'));
      check(op?.task === task && op.operationId === stage.operation);
      check(op.nodeKey === module + '.' + action && op.pipelineClass === pipeline);
      check(op.workflowId === workflowId);
    } else check(module === (stage.module ?? 'modules.Image') && !op);

    for (const key of stage.editable ?? []) {
      const field = node.data.params[key];
      check(field && !field.isConnected && !field.hidden && !field.disabled);
      if (root) {
        const binding = root.data.blockInstanceV2!.effectiveInterface.controls.filter(
          (c) => root.id + '/' + c.binding.nodeId === node.id && c.binding.fieldId === key,
        );
        check(binding.length === 1);
      }
    }
    const fields = new Set([...Object.keys(stage.fixed), ...Object.keys(node.data.params)]);
    for (const key of fields) {
      if (stage.editable?.includes(key)) continue;
      if ((action === 'Load' && key === 'label') || (action === 'Preview' && key === 'preview')) continue;
      check(
        JSON.stringify(value(node, key)) === JSON.stringify(stage.fixed[key]),
        action + ' · ' + key.replace(/_/gu, ' ') + ' is a desktop-only setting.',
      );
    }
    byId.set(node.id, action);
    nodes.set(action, node);
    rootIds.set(action, root?.id ?? node.id);
  }
  check(new Set(rootIds.values()).size === count);
  const missing = new Set(wires);
  for (const edge of flat.edges) {
    const source = byId.get(edge.source);
    const target = byId.get(edge.target);
    check(source && target && edge.sourceHandle && edge.targetHandle);
    const output = nodes.get(source)!.data.params[edge.sourceHandle];
    const input = nodes.get(target)!.data.params[edge.targetHandle];
    check(output?.display === 'output' && input?.display === 'input' && typeof output.type === 'string');
    check(Array.isArray(input.type) ? input.type.includes(output.type) : input.type === output.type);
    check(!edge.data?.connectionType || edge.data.connectionType === output.type);
    check(missing.delete(source + '.' + edge.sourceHandle + ' ' + target + '.' + edge.targetHandle + ' ' + output.type));
  }
  check(!missing.size);
  return { graph, nodes, rootIds, task, stages, token: draft.token, tabId: draft.tabId };
}

function stringValue(node: CustomNodeType, key: string) {
  const text = value(node, key);
  check(typeof text === 'string', 'Check the ' + key.replace(/_/gu, ' ') + ' value.');
  return text;
}

function checkPngPaths(files: unknown, limit: number): asserts files is string[] {
  check(Array.isArray(files) && files.length <= limit && Array.from(files).every(
    (file) => typeof file === 'string' && /^@data\/images\/web-[\w-]+\.png$/u.test(file)),
    limit === 1 ? 'Choose one PNG from this browser.' : 'Choose up to two PNGs from this browser.');
}

/** Blank prompts and empty input slots remain selectable before Run. */
export function readBrowserRun() {
  const { nodes, rootIds, task, token, tabId } = inspectStarter();
  const output = task === 'image_to_text' ? 'GenerateImageVideoText' : task === 'text_to_video' ? 'ExportAsset' : 'Preview';
  const base = { token, tabId, outputNodeId: rootIds.get(output)! };
  if (task === 'text_to_audio' || task === 'text_to_video') {
    const audio = task === 'text_to_audio';
    const input = audio ? 'WorkflowSemanticGeneration' : 'WorkflowTextEncode';
    const denoise = audio ? 'WorkflowDenoise' : 'WorkflowVideoDenoise';
    const source = nodes.get(input)!;
    const generation = nodes.get(denoise)!;
    const media = {
      ...base, modelNodeId: rootIds.get('ModelsLoader')!, promptNodeId: rootIds.get(input)!,
      generationNodeId: rootIds.get(denoise)!, prompt: stringValue(source, 'prompt'),
      seed: integer(audio ? source : generation, 'seed'), steps: integer(generation, 'num_inference_steps'),
    };
    if (audio) return {
      ...media, task: 'text_to_audio' as const,
      lyrics: stringValue(source, 'lyrics'), duration: integer(source, 'audio_duration'),
    };
    return {
      ...media, task: 'text_to_video' as const, negativePrompt: stringValue(source, 'negative_prompt'),
      width: videoPreset.width, height: videoPreset.height, frames: videoPreset.frames, fps: videoPreset.fps,
    };
  }
  if (task === 'text_to_image' || task === 'edit_image' || task === 'multi_image_reference_edit') {
    const generation = nodes.get('Denoise')!;
    const image = {
      ...base, prompt: stringValue(nodes.get('EncodePrompt')!, 'prompt'),
      modelNodeId: rootIds.get('ModelsLoader')!, promptNodeId: rootIds.get('EncodePrompt')!,
      generationNodeId: rootIds.get('Denoise')!,
      steps: integer(generation, 'num_inference_steps'), seed: integer(generation, 'seed'),
    };
    if (task === 'multi_image_reference_edit') {
      const files = filesForInput(nodes.get('Load')!, 2);
      return {
        ...image, task: 'multi_image_reference_edit' as const,
        inputNodeId: rootIds.get('Load')!, files, width: 512, height: 512,
      };
    }
    const sized = {
      ...image,
      width: integer(generation, 'width'), height: integer(generation, 'height'),
    };
    if (task === 'text_to_image') return { ...sized, task: 'text_to_image' as const };
    return {
      ...sized, task: 'edit_image' as const, inputNodeId: rootIds.get('Load')!,
      file: filesForInput(nodes.get('Load')!, 1)[0] ?? '',
    };
  }
  const file = filesForInput(nodes.get('Load')!, 1)[0] ?? '';
  if (task === 'image_to_text') {
    const generation = nodes.get('GenerateImageVideoText')!;
    const prompt = value(generation, 'prompt');
    check(typeof prompt === 'string', 'Enter an image description request.');
    check(generation.data.params.text?.display === 'output' && generation.data.params.text.type === 'string');
    return {
      ...base, task: 'image_to_text' as const, inputNodeId: rootIds.get('Load')!, file,
      modelNodeId: rootIds.get('LoadImageTextToTextModel')!, generationNodeId: base.outputNodeId,
      prompt, maxNewTokens: integer(generation, 'max_new_tokens'),
    };
  }
  return {
    ...base, task: 'depth_estimation' as const,
    modelNodeId: rootIds.get('LoadDepthEstimationModel')!, inputNodeId: rootIds.get('Load')!,
    generationNodeId: rootIds.get('PredictDepth')!, file,
  };
}

function filesForInput(source: CustomNodeType, limit: number) {
  const raw = value(source, 'file');
  if (raw === undefined || raw === '') return [];
  const files = Array.isArray(raw) ? raw : [raw];
  checkPngPaths(files, limit);
  return files;
}

type FieldEdits = Record<string, Record<string, number | string | string[]>>;

/** One history entry for an explicit choice, including changes across native stages. */
function editFields(starter: ReturnType<typeof inspectStarter>, edits: FieldEdits, label: string) {
  const { graph, stages, rootIds, nodes } = starter;
  const changes = new Map<string, CustomNodeType>();
  for (const [action, fields] of Object.entries(edits)) {
    const target = nodes.get(action);
    const rootId = rootIds.get(action);
    check(target && rootId);
    const root = graph.nodes.find((node) => node.id === rootId)!;
    for (const [fieldId, next] of Object.entries(fields)) {
      check(stages[action]?.editable?.includes(fieldId));
      if (JSON.stringify(value(target, fieldId)) === JSON.stringify(next)) continue;
      const changed = changes.get(rootId) ?? structuredClone(root);
      if (changed.data.blockInstanceV2) {
        const nodeId = target.id.slice(rootId.length + 1);
        changed.data.blockInstanceV2 = setBlockFieldValuesV1(changed.data.blockInstanceV2, [{ nodeId, fieldId }], next);
      } else changed.data.params[fieldId]!.value = next;
      changes.set(rootId, changed);
    }
  }
  if (!changes.size) return;
  commitOperationGraph(
    { ...graph, nodes: graph.nodes.map((node) => changes.get(node.id) ?? node) },
    captureWorkflowOperationContext(), operationGraphSignature(graph), label, { preserveSelection: true },
  );
}

/** Commit only the two browser-supported fields on the native caption node. */
export function setCaptionParameters({ prompt, maxNewTokens }: { prompt: string; maxNewTokens: number }) {
  check(typeof prompt === 'string' && prompt.length <= 1200, 'Use a prompt up to 1,200 characters.');
  check(Number.isInteger(maxNewTokens) && maxNewTokens >= 1 && maxNewTokens <= 256,
    'Choose between 1 and 256 new tokens.');
  const starter = inspectStarter();
  check(starter.task === 'image_to_text');
  editFields(starter, { GenerateImageVideoText: { prompt, max_new_tokens: maxNewTokens } }, 'Set image caption settings');
}

/** One undoable native edit. Never write a website model ID to a desktop loader. */
export function setBrowserParameters({ size, seed }: { size: number; seed: number }) {
  check([512, 768, 1024].includes(size) && Number.isInteger(seed) && seed >= 0 && seed <= 0xffffffff,
    'Choose a supported square size and a seed between 0 and 4294967295.');
  const starter = inspectStarter();
  check(starter.task === 'text_to_image');
  editFields(starter, { Denoise: { width: size, height: size, seed, num_inference_steps: 4 } }, 'Set browser generation settings');
}

export function setMediaParameters({ task, seed, prompt, negativePrompt, lyrics }: {
  task: 'text_to_video' | 'text_to_audio' | 'edit_image' | 'multi_image_reference_edit';
  seed: number;
  prompt: string;
  negativePrompt?: string;
  lyrics?: string;
}) {
  const starter = inspectStarter();
  check(starter.task === task);
  check(Number.isInteger(seed) && seed >= 0 && seed <= 0xffffffff, 'Use a whole seed from 0 to 4294967295.');
  check(typeof prompt === 'string' && prompt.length <= 1200, 'Use a prompt up to 1,200 characters.');
  if (task === 'text_to_video') {
    const negative = negativePrompt ?? stringValue(starter.nodes.get('WorkflowTextEncode')!, 'negative_prompt');
    check(typeof negative === 'string' && negative.length <= 1200, 'Use a negative prompt up to 1,200 characters.');
    editFields(starter, {
      WorkflowTextEncode: { prompt, negative_prompt: negative },
      WorkflowVideoDenoise: { seed, num_inference_steps: videoPreset.steps },
    }, 'Set browser video settings');
  } else if (task === 'text_to_audio') {
    const words = lyrics ?? stringValue(starter.nodes.get('WorkflowSemanticGeneration')!, 'lyrics');
    check(typeof words === 'string' && words.length <= 2000, 'Use lyrics up to 2,000 characters.');
    editFields(starter, {
      WorkflowSemanticGeneration: { prompt, lyrics: words, seed, audio_duration: 5 },
      WorkflowDenoise: { num_inference_steps: 8 },
    }, 'Set browser music settings');
  } else {
    check(task === 'edit_image' || task === 'multi_image_reference_edit');
    editFields(starter, {
      EncodePrompt: { prompt },
      Denoise: { seed, num_inference_steps: 8, ...(task === 'edit_image' ? { width: 512, height: 512 } : {}) },
    }, 'Set browser image edit settings');
  }
}

/** Replace both ordered references atomically after the browser has stored each PNG. */
export function setMediaFiles({ token, files }: { token: string; files: string[] }) {
  const starter = inspectStarter();
  check(starter.task === 'multi_image_reference_edit');
  if (starter.token !== token) throw new Error('The workflow changed. Select the reference images again.');
  checkPngPaths(files, 2);
  editFields(starter, { Load: { file: [...files] } }, 'Set reference images');
}
