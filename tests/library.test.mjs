import test from 'node:test'
import assert from 'node:assert/strict'
import { frame, supportedSize, initialEdit } from '../src/library/transform.ts'
import { entry, validEntry } from '../src/library/storage.ts'

test('bounded crop and orientation use source coordinates and preserve the original', () => {
  const full = frame(2592, 1728, initialEdit)
  assert.deepEqual(full, { x: 0, y: 0, w: 2592, h: 1728, width: 2592, height: 1728 })
  const crop = frame(2592, 1728, { ...initialEdit, aspect: 1, x: 100 })
  assert.deepEqual(crop, { x: 864, y: 0, w: 1728, h: 1728, width: 1728, height: 1728 })
  const rotated = frame(1024, 512, { ...initialEdit, zoom: 200, turns: 1 })
  assert.deepEqual(rotated, { x: 256, y: 128, w: 512, h: 256, width: 256, height: 512 })
  for (const [w, h] of [
    [1, 8192],
    [100, 100],
    [37, 56],
    [2048, 1023],
  ]) {
    for (const aspect of [0, 1, 4 / 3, 16 / 9, 9 / 16]) {
      const crop = frame(w, h, { ...initialEdit, aspect, zoom: 300, x: 100, y: 100 })
      assert(crop.w >= 1 && crop.h >= 1 && crop.x >= 0 && crop.y >= 0)
      assert(crop.x + crop.w <= w && crop.y + crop.h <= h)
    }
  }
  assert(supportedSize(4096, 4096))
  for (const pair of [
    [0, 1],
    [-1, 2],
    [4097, 4096],
    [0.5, 5],
    [1, Infinity],
    [8193, 1],
  ])
    assert(!supportedSize(...pair))
})

test('Library stores a bounded local PNG and reusable prompt separately from the source prompt', async () => {
  const header = new Uint8Array([
    137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 4, 0, 0, 0, 2,
  ])
  const image = {
    id: 'test',
    width: 4,
    height: 2,
    src: 'blob:temporary',
    alt: 'source',
    model: 'Bonsai',
    title: 'A',
    prompt: 'original',
    seed: 0,
    blob: new Blob([header], { type: 'image/png' }),
  }
  const stored = await entry(image, 'A', 'replacement')
  assert.equal(stored.prompt, 'replacement')
  assert.equal(stored.originalPrompt, 'original')
  assert.equal(stored.seed, 0)
  assert(!('src' in stored))
  assert(await validEntry(stored))
  for (const fields of [
    { id: '../escape' },
    { prompt: 'x'.repeat(1201) },
    { model: {} },
    { seed: -1 },
    { seed: 2 ** 32 },
    { seed: 1.5 },
    { height: 3 },
    { width: 0 },
    { blob: new Blob([header], { type: 'image/svg+xml' }) },
    { blob: new Blob(['bad'], { type: 'image/png' }) },
  ])
    assert.equal(await validEntry({ ...stored, ...fields }), false)
})
