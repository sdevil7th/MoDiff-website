import assert from 'node:assert/strict'
import { test } from 'node:test'

// Exercise the invite edition in this test file's own Node process. The shipped
// browser build replaces the constant at compile time, before any script runs.
globalThis.__MODIFF_INVITE__ = true
const media = await import('../src/media/index.ts')
const { mediaKey, mediaModel, QWEN_ROOT, QWEN_DENOISER, QWEN_TEXT } = await import('../src/media/protocol.ts')
const { mediaFetch } = await import('../src/media/request.ts')
const { beginMediaCache } = await import('../src/media/cache.ts')
const image = new Blob(['fixture'], { type: 'image/png' })
const requests = [
  { task: 'edit_image', images: [image] },
  { task: 'multi_image_reference_edit', images: [image, image] },
].map((r) => ({ ...r, seed: 5, prompt: 'Make the sail yellow' }))

test('invite media allowlists exclude both edits and all associated downloads and cache operations', async () => {
  assert.deepEqual(Object.keys(media.MEDIA_MODELS).sort(), ['ace', 'wan'])
  assert.deepEqual(media.MEDIA_TASKS, { text_to_video: 'wan', text_to_audio: 'ace' })
  assert.deepEqual([QWEN_ROOT, QWEN_DENOISER, QWEN_TEXT], ['', '', ''])
  assert.throws(() => mediaModel('qwen'), /Unsupported/)
  assert.throws(() => mediaKey(['text_to_video']), /Unsupported/)
  assert.throws(() => media.mediaResources('qwen'), /Unsupported/)
  await assert.rejects(beginMediaCache('qwen'), /Unsupported/)
  await assert.rejects(media.clearMediaCache('qwen'), /Unsupported/)
  const signal = new AbortController().signal
  const network = () => assert.fail('Unexpected network call')
  assert.throws(() => mediaFetch('qwen', signal, network), /Unsupported/)
  for (const [task, key] of Object.entries(media.MEDIA_TASKS)) {
    assert.equal(mediaModel(mediaKey(task)), media.MEDIA_MODELS[key])
    media.validateMedia({ task, seed: 5, prompt: 'Waves' })
    const request = mediaFetch(key, signal, network)
    await assert.rejects(
      request(
        'https://huggingface.co/Qwen/Qwen-Image-2.1-Turbo/resolve/fc13ba1986fcb905854dc8de2f52eee395f49b5b/model_index.json',
      ),
      /blocked/,
    )
  }
})

test('invite rejects edit messages before constructing a worker or starting a GPU check', async (t) => {
  const prior = globalThis.self
  t.after(() => {
    if (prior === undefined) delete globalThis.self
    else globalThis.self = prior
  })
  for (const request of requests) {
    await assert.rejects(media.runMedia(request), /Unsupported media task/)
    const first = Promise.withResolvers()
    globalThis.self = { postMessage: first.resolve }
    // A worker accepts one message. Import a fresh instance for each request.
    await import('../src/media/media.worker.ts?' + request.task)
    self.onmessage({ data: request })
    assert.deepEqual(await first.promise, { error: 'Unsupported media task.', gpu: false })
  }
})
