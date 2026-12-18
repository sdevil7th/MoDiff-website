import assert from 'node:assert/strict'
import test from 'node:test'
import { checkRecovery } from './recovery-evidence.mjs'
import { partSize } from '../src/assist/protocol.ts'

const series = 'test'
function verify(task, first, next, changes) {
  const stop = { series, interruptionVerified: true, recovery: first }
  const resume = {
    series,
    result: {},
    weightGets: 1,
    weightBytes: next.tensorBytes + 1,
    probes: 0,
    recovery: next,
  }
  checkRecovery(task, stop, resume)
  for (const change of changes) {
    const pair = structuredClone([stop, resume])
    change(...pair)
    assert.throws(() => checkRecovery(task, ...pair), /AssertionError/, String(change))
  }
}

test('GPU recovery receipts require real saved spans covered by the interrupted transfer', () => {
  const persistedBytes = 350_000_000
  const end = persistedBytes + 100
  const chunks = [[0, 100, end, 'a'.repeat(64)]]
  const first = { persistedBytes, chunks, ranges: [[0, 0, end]], blockedRequests: 3 }
  const next = {
    persistedBytes,
    chunks,
    reusedBytes: persistedBytes,
    repeatedBytes: 0,
    completedBytes: persistedBytes + 10000,
    blockedRequests: 0,
    ranges: [[0, end, end + 10000]],
    tensorBytes: 10000,
    metadataBytes: 0,
  }
  verify('wan', first, next, [
    (stop) => (stop.recovery.chunks = []),
    (stop) => (stop.recovery.ranges[0][2] -= 1),
    (_, resume) => (resume.recovery.ranges[0] = [0, end - 1, end + 9999]),
    (_, resume) => (resume.weightBytes += 50000),
  ])
})

test('ONNX recovery receipts require exact checkpoint totals and accounted requests', () => {
  const name = 'onnx/model_quantized.onnx'
  const first = {
    saved: [{ name, offset: 0, bytes: partSize, hash: 'a'.repeat(64) }],
    persistedBytes: partSize,
  }
  const next = {
    ...first,
    repeatedBytes: 0,
    reusedBytes: partSize,
    completedBytes: partSize + 10000,
    tensorBytes: 10000,
    responses: [{ name, range: 'bytes=' + partSize + '-', status: 206 }],
  }
  verify('depth', first, next, [
    (stop) => (stop.recovery.persistedBytes -= 1),
    (_, resume) => (resume.weightGets += 1),
    (_, resume) => (resume.weightBytes += partSize),
    (_, resume) => (resume.recovery.responses[0].range = 'bytes=0-'),
  ])
})
