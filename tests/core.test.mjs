import test from 'node:test'
import assert from 'node:assert/strict'
import { currentPage, studioEvent, seedValue, safeName, byteSize } from '../src/core.ts'
import { MODEL } from '../src/generation/protocol.ts'
import gallery from '../src/gallery.json' with { type: 'json' }

test('routes round-trip including the Playground short link', () => {
  assert.equal(currentPage('/'), 'studio')
  assert.equal(currentPage('/library'), 'library')
  assert.equal(currentPage('/models'), 'models')
  assert.equal(currentPage('/playground/index.html'), 'playground')
  assert.equal(currentPage('/examples/'), 'examples')
  assert.equal(currentPage('/app'), 'studio')
  assert.equal(currentPage('/get-started/'), 'install')
  assert.equal(currentPage('/studio/'), undefined)
  assert.equal(currentPage('/unknown/'), undefined)
})
test('bounded seed respects the full unsigned range', () => {
  for (const invalid of ['', ' 3', '43.5', '-5', '1e3', '4294967296', '0x01', 'NaN'])
    assert.equal(seedValue(invalid), undefined)
  assert.equal(seedValue('0'), 0)
  assert.equal(seedValue('4294967295'), 4294967295)
})
test('only the embedded same-origin editor can signal the shell', () => {
  const origin = 'https://modiff.sourav-das.in'
  const frame = {}
  const msg = { source: frame, origin, data: { type: 'modiff:generate' } }
  assert.equal(studioEvent(msg, origin, frame), 'modiff:generate')
  for (const type of ['modiff:prompt', 'modiff:image', 'modiff:insert']) {
    const event = { ...msg, data: { type, token: 'review', nodeId: 'example' } }
    assert.equal(studioEvent(event, origin, frame), type)
    assert.equal(studioEvent(event, origin, {}), undefined)
    assert.equal(studioEvent({ ...event, origin: 'null' }, origin, frame), undefined)
  }
  assert.equal(studioEvent({ ...msg, origin: 'https://sourav-das.in' }, origin, frame), undefined)
  assert.equal(studioEvent(msg, origin, {}), undefined)
  assert.equal(studioEvent({ ...msg, data: { type: 'modiff:run' } }, origin, frame), undefined)
  assert.equal(studioEvent({ ...msg, data: null }, origin, frame), undefined)
  assert.equal(studioEvent({ ...msg, source: null }, origin, null), undefined)
})
test('only public media, harmless export names and a pinned model', () => {
  assert.match(MODEL.revision, /^[0-9a-f]{40}$/)
  assert.equal(byteSize(MODEL.sizeBytes), '3.9 GB')
  assert.match(safeName('../../unsafe#file'), /^modiff-[\w-]+\.png$/)
  assert.equal(gallery.length, 8)
  for (const p of gallery) {
    assert.match(p.src, /^\/gallery\/[\w-]+\.webp$/)
    assert.match(
      p.source,
      /^https:\/\/huggingface.co\/datasets\/sourav-das\/modiff-template-gallery\/blob\/[a-f0-9]{40}\//,
    )
    assert(p.alt && p.credit && p.prompt.length < 1200)
  }
})
