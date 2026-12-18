import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mediaResources } from '../src/media/protocol.ts'
import { aceRepairBudget, takeAceRange, validateTransfer } from './media-evidence.mjs'

// Offline transfer fixtures only. No device, browser profile or saved QA artifacts.
const { weights } = mediaResources('ace')
function fixture(deduplicate) {
  const ranges = []
  for (const [key, count] of aceRepairBudget()) {
    const [index, range] = key.split(':')
    const [start, end] = range.slice(6).split('-').map(Number)
    const bytes = end - start + 1
    for (let i = 0; i < (deduplicate ? 1 : count); i++) ranges.push([Number(index), range, bytes])
  }
  return {
    task: 'ace',
    modelKey: 'ace',
    mode: 'repair',
    upgradedFrom: { failedRestart: { mode: 'cached' } },
    before: { caches: ['resource-cache-v1'], databases: ['safetensors-cache-v1'] },
    listed: false,
    inventoryStatus: 'Partial download',
    freshChoice: true,
    confirmed: true,
    elapsedMs: 1,
    unmeasured: 0,
    errors: [],
    saved: true,
    restored: true,
    listedAfter: true,
    ranges,
    probes: 0,
    weightBytes: ranges.reduce((n, row) => n + row[2], 0),
    weightGets: ranges.length,
    weightFiles: [weights[0], weights[1], weights[3]].sort(),
  }
}

test('ACE repair permits only the observed ranges, with or without four repeated reads', () => {
  const full = fixture(false)
  const unique = fixture(true)
  assert.deepEqual([full.weightGets, full.weightBytes], [66, 4_668_544])
  assert.deepEqual([unique.weightGets, unique.weightBytes], [62, 4_660_352])
  validateTransfer(full)
  validateTransfer(unique)
  const budget = aceRepairBudget()
  assert(!takeAceRange(budget, 0, 'bytes=37489-39536'))
  assert(!takeAceRange(budget, 2, 'bytes=3162063944-3164030023'))
  for (const [index, range] of full.ranges) assert(takeAceRange(budget, index, range))
  assert(!takeAceRange(budget, 0, 'bytes=37488-39535'))
  assert(!takeAceRange(budget, 1, 'bytes=809599576-811519575'))
  // Even a permitted duplicate cannot substitute for another required row.
  const rows = unique.ranges.filter(([index]) => index === 0)
  assert.equal(rows.length, 58)
  rows[1][1] = rows[0][1]
  assert.throws(() => validateTransfer(unique), /Missing ACE repair range/)
})

test('repair requires the previous failed restart, partial inventory and a complete result', () => {
  const record = fixture(false)
  for (const change of [
    { upgradedFrom: undefined },
    { listed: true },
    { inventoryStatus: 'Downloaded' },
    { listedAfter: false },
    { freshChoice: false },
    { task: 'wan' },
    { unmeasured: 1 },
    { weightBytes: 4_649_999 },
    { weightBytes: 4_850_001 },
    { weightBytes: record.weightBytes + 1 },
    { weightFiles: [...record.weightFiles, weights[2]] },
    { probes: 1 },
  ])
    assert.throws(() => validateTransfer({ ...record, ...change }))
})

test('repair transfers never qualify as clean upgrades, saved restarts or fresh warm drafts', () => {
  for (const mode of ['upgrade', 'cached', 'new-cached']) {
    const dirty = { ...fixture(false), mode, listed: true, savedChoiceRestored: mode === 'cached' }
    assert.throws(() => validateTransfer(dirty), /Model weights downloaded on restart/)
    const clean = { ...dirty, ranges: [], weightFiles: [], weightBytes: 0, weightGets: 0 }
    validateTransfer(clean)
    assert.throws(() => validateTransfer({ ...clean, weightGets: 1 }))
    assert.throws(() => validateTransfer({ ...clean, listed: false }))
    assert.throws(() => validateTransfer({ ...clean, freshChoice: false, savedChoiceRestored: false }))
  }
})
