import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { brotliDecompressSync } from 'node:zlib'
import { normalizeSnapshot } from '../scripts/studio/normalize.mjs'

function snapshot(name) {
  return brotliDecompressSync(readFileSync(new URL('../scripts/studio/' + name + '.json.br', import.meta.url)), {
    maxOutputLength: 40_000_000,
  })
}

const tasks = snapshot('tasks')
const before = JSON.parse(tasks)
test('the pinned caption starter requires its model selector and image, never the outgoing model wire', () => {
  const original = before.image_to_text.starter
  assert(original.requiredInputs.some((r) => r.operationId === 'model.load' && r.field === 'model'))
  const data = JSON.parse(normalizeSnapshot('tasks', tasks))
  const starter = data.image_to_text.starter
  const loader = starter.nodes.find((n) => n.operation.operationId === 'model.load')
  const reviewed = JSON.parse(snapshot('operations'))['AutoModelForImageTextToText/image_to_text/']
  const declared = reviewed.nodes.find((n) => n.operation.operationId === 'model.load')
  assert.deepEqual(loader.node.params.model, declared.node.params.model)
  assert.deepEqual(starter.requiredInputs, [
    { operationId: 'image.caption', field: 'images' },
    { operationId: 'model.load', field: 'model_id' },
  ])
  assert.equal(loader.node.params.model_id.required, true)
  assert.equal(data.image_to_text.unbound, true)
  const expected = structuredClone(before)
  expected.image_to_text.starter.nodes.find((n) => n.operation.operationId === 'model.load').node.params.model =
    declared.node.params.model
  expected.image_to_text.starter.requiredInputs = starter.requiredInputs
  assert.deepEqual(data, expected)
  assert.deepEqual(JSON.parse(tasks), before)
})

test('the correction never touches another snapshot, revision or previously corrected buffer', () => {
  assert.equal(normalizeSnapshot('operations', tasks), tasks)
  const other = Buffer.concat([tasks, Buffer.from('\n')])
  assert.equal(normalizeSnapshot('tasks', other), other)
  const repaired = normalizeSnapshot('tasks', tasks)
  assert.equal(normalizeSnapshot('tasks', repaired), repaired)
})

test('all browser task requirements still refer to available, unconnected, non-output fields', () => {
  for (const [name, { starter }] of Object.entries(JSON.parse(normalizeSnapshot('tasks', tasks)))) {
    for (const { field, operationId } of starter.requiredInputs) {
      const param = starter.nodes.find((n) => n.operation.operationId === operationId)?.node.params[field]
      assert(param && !param.hidden && param.display !== 'output', name + ' ' + operationId + ' ' + field)
      assert(!starter.edges.some((e) => e.target === operationId && e.targetHandle === field))
    }
  }
})
