import assert from 'node:assert/strict'
import { test } from 'node:test'
import { validateTransfer } from './media-evidence.mjs'

test('a second editing task may reuse a model and fetch sparse text rows only', () => {
  const shared = {
    task: 'multi',
    modelKey: 'qwen',
    mode: 'shared',
    confirmed: true,
    researchConfirmed: true,
    checkedOrder: true,
    before: { caches: ['resource-cache-v1'], databases: ['gguf-cache-v1'] },
    listed: true,
    freshChoice: true,
    elapsedMs: 1,
    unmeasured: 0,
    errors: [],
    saved: true,
    restored: true,
    listedAfter: true,
    weightBytes: 32768,
    textEncoderBytes: 32768,
    weightGets: 1,
  }
  validateTransfer(shared)
  assert.throws(() => validateTransfer({ ...shared, weightBytes: 32769 }), /beyond text embeddings/)
  const large = 200_000_000
  assert.throws(() => validateTransfer({ ...shared, textEncoderBytes: large, weightBytes: large }), /large text embedding/)
  assert.throws(() => validateTransfer({ ...shared, mode: 'new-cached' }), /downloaded on restart/)
  assert.throws(() => validateTransfer({ ...shared, mode: 'cold' }))
  assert.throws(() => validateTransfer({ ...shared, researchConfirmed: false }))
  assert.throws(() => validateTransfer({ ...shared, checkedOrder: false }))
})
