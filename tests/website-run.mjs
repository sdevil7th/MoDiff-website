// Exercises the real pinned stores hydrated by starters.mjs. This verifies the
// authoring boundary, while browser tests verify inference and cache behavior.
import assert from 'node:assert/strict'

export async function verifyWebsiteRun({ load, flow, editor, key, png, path, enabled }) {
  const {
    readBrowserRun: read,
    setBrowserParameters: set,
    setCaptionParameters: caption,
    setMediaParameters: setMedia,
    setMediaFiles: setFiles,
  } = await load('studio/websiteRun')
  const media = ['text_to_video', 'text_to_audio', 'edit_image', 'multi_image_reference_edit'].includes(key)
  const editing = key === 'edit_image' || key === 'multi_image_reference_edit'
  if (!enabled) {
    assert.throws(read, Error, 'Unexpected browser support for ' + key)
    if (editing) {
      // Even a perfectly valid owner starter must stay editable without
      // allowing its restricted shortcuts to modify the invite graph.
      const before = flow.getState().toObject()
      assert.throws(() => setMedia({ task: key, seed: 1, prompt: 'A sailboat' }), /run on desktop/)
      assert.throws(() => setFiles({ token: editor.inspect().token, files: [path] }), /run on desktop/)
      assert.deepEqual(flow.getState().toObject(), before)
    }
    return
  }

  const initial = read()
  assert.equal(initial.task, key)
  assert.equal(initial.tabId, 'tab')
  assert.equal(initial.token, editor.inspect().token)
  const snapshot = flow.getState().toObject()
  const ids = [
    initial.modelNodeId,
    initial.generationNodeId,
    initial.outputNodeId,
    initial.promptNodeId ?? initial.inputNodeId,
  ]
  if (editing) ids.push(initial.inputNodeId)
  assert.deepEqual([...new Set(ids)].sort(), snapshot.nodes.map((n) => n.id).sort())
  if (key === 'image_to_text') {
    assert.equal(initial.outputNodeId, initial.generationNodeId)
    assert.equal(snapshot.nodes.length, 3)
  } else {
    assert.equal(snapshot.nodes.length, editing ? 5 : 4)
    assert.throws(() => caption({ prompt: 'Read', maxNewTokens: 32 }))
  }

  // Keep malformed variants in memory and outside the native history stack.
  function variant(change, test = () => assert.throws(read)) {
    const next = structuredClone(snapshot)
    change(next)
    flow.getState().replaceGraph(next)
    try {
      test()
    } finally {
      flow.getState().replaceGraph(snapshot)
    }
  }
  variant(({ nodes }) => {
    const extra = structuredClone(nodes[0])
    extra.id = 'extra'
    if (extra.data.blockInstanceV2) extra.data.blockInstanceV2.instanceId = extra.id
    nodes.push(extra)
  })
  flow.getState().setNodeUiState(initial.generationNodeId, { disabled: true })
  assert.throws(read, /Enable every starter stage/)
  flow.getState().replaceGraph(snapshot)
  variant(({ edges }) => edges.pop())
  variant(({ edges }) => {
    edges[0].sourceHandle = 'unrecognized_output'
  })
  variant(({ edges }) => {
    edges[1] = { ...edges[0], id: edges[1].id }
  })

  const { setBlockInstanceValueV2 } = await load('studio/blockRuntimeV2')
  function setting(id, field, value) {
    return ({ nodes }) => {
      const data = nodes.find((n) => n.id === id).data
      const block = data.blockInstanceV2
      if (!block) {
        data.params[field].value = value
        return
      }
      const control = block.effectiveInterface.controls.find((c) => c.binding.fieldId === field)
      data.blockInstanceV2 = setBlockInstanceValueV2(block, control.controlId, value)
    }
  }
  if (key !== 'image_to_text' && key !== 'text_to_audio' && key !== 'text_to_video')
    variant(setting(initial.outputNodeId, 'export', '1'))
  variant(setting(initial.modelNodeId, 'revision', 'custom'))
  if (key !== 'multi_image_reference_edit')
    assert.throws(() => setFiles({ token: read().token, files: [path] }))
  if (media) {
    assert.equal(initial.seed, 0)
    assert.equal(initial.steps, key === 'text_to_video' ? 50 : key === 'text_to_audio' ? 30 : 40)
    assert.throws(() => set({ size: 512, seed: 42 }))
    variant(setting(initial.modelNodeId, 'repo_id', { source: 'hub', value: 'example/model' }))
    variant(({ edges }) => {
      edges[0].targetHandle = 'video'
    })
    // Keep the same node and wire counts while changing one endpoint or an
    // inner Block binding. A task label alone must never authorize the draft.
    variant(({ edges }) => {
      const target = edges[0].targetHandle
      edges[0].targetHandle = edges[1].targetHandle
      edges[1].targetHandle = target
    })
    const generationBlock = ({ nodes }) =>
      nodes.find((n) => n.id === initial.generationNodeId).data.blockInstanceV2
    function malformedBlock(change) {
      const next = structuredClone(snapshot)
      change(next)
      // The native Block validator rejects altered hashes during hydration,
      // before the browser starter reader can inspect the graph.
      try {
        assert.throws(() => flow.getState().replaceGraph(next), /Invalid Block/)
      } finally {
        flow.getState().replaceGraph(snapshot)
      }
    }
    malformedBlock((graph) => generationBlock(graph).effectiveGraph.edges.pop())
    malformedBlock((graph) => {
      const controls = generationBlock(graph).effectiveInterface.controls
      controls.find((c) => c.binding.fieldId === 'num_inference_steps').binding.fieldId = 'seed'
    })
    malformedBlock((graph) => {
      generationBlock(graph).effectiveGraph.nodes[0].data.operationAuthoring.operation.workflowId = 'wrong'
    })
    malformedBlock((graph) => {
      generationBlock(graph).effectiveGraph.nodes[0].data.params.extra = { value: true }
    })
    const params = { task: key, prompt: 'A sailboat under a full moon', seed: 4294967295 }
    if (key === 'text_to_video') {
      assert.deepEqual([initial.width, initial.height, initial.frames, initial.fps], [512, 288, 17, 16])
      variant(setting(initial.generationNodeId, 'height', 256))
      variant(setting(initial.generationNodeId, 'num_frames', 33))
      variant(setting(initial.generationNodeId, 'history_size_long', 4))
      variant(setting(initial.outputNodeId, 'fps', 8))
      params.negativePrompt = 'blur'
      assert.throws(() => setMedia({ ...params, negativePrompt: 'a'.repeat(1201) }))
    } else if (key === 'text_to_audio') {
      assert.equal(initial.duration, 60)
      variant(({ nodes }) => {
        nodes.find((n) => n.id === initial.outputNodeId).data.module = 'modules.Image'
      })
      params.lyrics = '[Verse]\nAt dawn, we set sail'
      assert.throws(() => setMedia({ ...params, lyrics: 'a'.repeat(2001) }))
    } else {
      assert.equal(initial.width, key === 'edit_image' ? 1024 : 512)
      variant(setting(initial.promptNodeId, 'negative_prompt', 'cloudy'))
      variant(setting(initial.promptNodeId, 'seed', 12))
      variant(setting(initial.inputNodeId, 'file', ['@data/images/desktop.png']))
      variant(({ edges }) => {
        edges.find((e) => e.source === initial.inputNodeId).sourceHandle = 'mask'
      })
      if (key === 'edit_image') {
        assert.equal(initial.file, '')
        variant(setting(initial.inputNodeId, 'file', [path, path]))
        await editor.addPng(png, { token: read().token, nodeId: initial.inputNodeId })
        assert.equal(read().file, path)
        flow.getState().undo()
      } else {
        const other = '@data/images/web-reference.png'
        assert.deepEqual(initial.files, [])
        const token = read().token
        for (const files of [
          [path, path, path],
          ['@data/images/outside.png'],
          [path, '@data/images/web-../other.png'],
          ['https://example.invalid/image.png'],
          [''],
          [null],
        ]) {
          assert.throws(() => setFiles({ token, files }))
        }
        setFiles({ token, files: [path] })
        assert.throws(() => setFiles({ token, files: [other] }))
        assert.deepEqual(read().files, [path])
        assert(!JSON.stringify(editor.exportWorkflow(read().token)).includes(path))
        setFiles({ token: read().token, files: [path, other] })
        assert.deepEqual(read().files, [path, other])
        assert.throws(() => editor.exportWorkflow(read().token), /Separate the browser image/)
        setFiles({ token: read().token, files: [other, path] })
        assert.deepEqual(read().files, [other, path])
        flow.getState().undo()
        assert.deepEqual(read().files, [path, other])
        flow.getState().redo()
        assert.deepEqual(read().files, [other, path])
        setFiles({ token: read().token, files: [] })
        assert.deepEqual(read().files, [])
        assert(!JSON.stringify(editor.exportWorkflow(read().token)).includes(path))
      }
    }
    const before = read()
    const prior = flow.getState().toObject()
    assert.throws(() => setMedia({ ...params, task: 'text_to_image' }))
    assert.throws(() => setMedia({ ...params, prompt: 'x'.repeat(1201) }))
    for (const seed of [-1, 1.5, 4294967296]) assert.throws(() => setMedia({ ...params, seed }))
    setMedia(params)
    const now = read()
    assert.notEqual(now.token, before.token)
    assert.deepEqual(now, {
      ...before,
      ...params,
      token: now.token,
      steps: key === 'text_to_video' ? 30 : 8,
      ...(key === 'text_to_audio' ? { duration: 5 } : {}),
      ...(editing ? { width: 512, height: 512 } : {}),
    })
    const after = flow.getState().toObject()
    assert.deepEqual(after.edges, prior.edges)
    const siblings = (g) => g.nodes.filter((n) => ![initial.generationNodeId, initial.promptNodeId].includes(n.id))
    assert.deepEqual(siblings(after), siblings(prior))
    assert.equal(editor.exportWorkflow(now.token).apiGraph, null)
    setMedia(params)
    flow.getState().undo()
    assert.deepEqual(read(), { ...before, token: read().token })
    flow.getState().redo()
    assert.deepEqual(read(), { ...now, token: read().token })
    flow.getState().undo()
    return
  }
  if (key !== 'text_to_image') {
    assert.equal(read().file, '')
    variant(({ nodes }) => {
      nodes.find((n) => n.id === initial.inputNodeId).data.params.image.type = 'audio'
    })
    variant(setting(initial.inputNodeId, 'file', ['@data/images/desktop.png']))
    variant(setting(initial.inputNodeId, 'file', [path, path]))
    variant(setting(initial.inputNodeId, 'alpha_channel', 'mask'))
    if (key === 'depth_estimation') variant(setting(initial.generationNodeId, 'processing_resolution', 768))
    assert.throws(() => set({ size: 512, seed: 42 }))
    const run = read()
    await editor.addPng(png, { token: run.token, nodeId: run.inputNodeId })
    assert.equal(read().file, path)
    assert.notEqual(read().token, run.token)
    flow.getState().undo()
    assert.equal(read().file, '')
    if (key === 'depth_estimation') return
    const gen = initial.generationNodeId
    assert.equal(initial.prompt, 'Describe the image.')
    assert.equal(initial.maxNewTokens, 256)
    variant(
      (graph) => {
        graph.nodes = graph.nodes.filter((node) => node.id !== initial.inputNodeId)
        graph.edges = graph.edges.filter((edge) => edge.source !== initial.inputNodeId)
      },
      () => assert.throws(read, /Start a new Image to text workflow/),
    )
    variant(({ edges }) => {
      edges.find((edge) => edge.source === initial.inputNodeId).sourceHandle = 'mask'
    })
    variant(({ edges }) => {
      edges.find((edge) => edge.source === initial.inputNodeId).targetHandle = 'video'
    })
    variant(setting(initial.modelNodeId, 'model_id', { source: 'hub', value: 'example/model' }))
    variant(setting(initial.modelNodeId, 'quantization_mode', 'int8'))
    variant(setting(gen, 'operation', 'enhance_prompt'))
    variant(setting(gen, 'use_chat_template', false))
    variant(setting(gen, 'do_sample', true))
    variant(setting(gen, 'num_beams', 2))
    variant(setting(gen, 'temperature', 0.7))
    variant(setting(gen, 'min_new_tokens', 3))
    variant(setting(gen, 'video', '@data/video.mp4'))
    variant(setting(gen, 'max_new_tokens', '17'), () => assert.equal(read().maxNewTokens, 17))
    variant(setting(gen, 'prompt', ''), () => assert.equal(read().prompt, ''))
    for (const maxNewTokens of [0, 2.5, 257]) {
      assert.throws(() => caption({ prompt: 'Read', maxNewTokens }))
    }
    assert.throws(() => caption({ prompt: 'x'.repeat(1201), maxNewTokens: 32 }))
    const edit = { prompt: 'What colour is the boat? ⛵', maxNewTokens: 24 }
    const before = read()
    caption(edit)
    const now = read()
    assert.notEqual(now.token, before.token)
    assert.deepEqual(now, { ...before, ...edit, token: now.token })
    const after = flow.getState().toObject()
    assert.deepEqual(after.edges, snapshot.edges)
    const siblings = (g) => g.nodes.filter((node) => node.id !== gen)
    assert.deepEqual(siblings(after), siblings(snapshot))
    assert.equal(editor.exportWorkflow(now.token).apiGraph, null)
    caption(edit)
    flow.getState().undo()
    assert.equal(read().prompt, initial.prompt)
    assert.equal(read().maxNewTokens, 256)
    flow.getState().redo()
    assert.equal(read().prompt, edit.prompt)
    assert.equal(read().maxNewTokens, 24)
    flow.getState().undo()
    return
  }

  assert.match(initial.prompt, /ceramic teapot/)
  for (const prompt of ['', 'new text ☀']) {
    variant(setting(initial.promptNodeId, 'prompt', prompt), () => assert.equal(read().prompt, prompt))
  }
  variant(setting(initial.promptNodeId, 'negative_prompt', 'blurry'))
  variant(setting(initial.promptNodeId, 'guidance_scale', 5))
  variant(setting(initial.generationNodeId, 'strength', 0.75))
  variant(setting(initial.modelNodeId, 'repo_id', { source: 'hub', value: 'example/model' }))
  for (const [size, seed] of [
    [256, 0],
    [768, -1],
    [512, 1.2],
    [512, 0x100000000],
  ]) {
    assert.throws(() => set({ size, seed }))
  }
  const settings = () => {
    const { width, height, steps, seed } = read()
    return [width, height, steps, seed]
  }
  const before = read()
  assert.deepEqual(settings(), [1024, 1024, 50, 0])
  set({ size: 512, seed: 0xffffffff })
  assert.deepEqual(settings(), [512, 512, 4, 0xffffffff])
  assert.notEqual(read().token, before.token)
  const after = flow.getState().toObject()
  const otherNodes = (g) => g.nodes.filter((n) => n.id !== initial.generationNodeId)
  assert.deepEqual(otherNodes(after), otherNodes(snapshot))
  assert.deepEqual(after.edges, snapshot.edges)
  const block = after.nodes.find((n) => n.id === initial.generationNodeId).data.blockInstanceV2
  assert.deepEqual(
    Object.keys(block.values)
      .map((k) => k.split(':').pop())
      .sort(),
    ['height', 'num_inference_steps', 'seed', 'width'],
  )
  assert.equal(editor.exportWorkflow(read().token).apiGraph, null)
  // Reapplying the same settings cannot add a second Undo step.
  set({ size: 512, seed: 0xffffffff })
  flow.getState().undo()
  assert.deepEqual(settings(), [1024, 1024, 50, 0])
  flow.getState().redo()
  assert.deepEqual(settings(), [512, 512, 4, 0xffffffff])
  flow.getState().undo()
}
