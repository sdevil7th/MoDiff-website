import { createHash } from 'node:crypto'

// MoDiff e24fabb9 unbind_starter also marks the caption loader's *output*
// named "model" as an empty required input. Keep the real model_id picker
// unbound. Never apply this exception to a new capture without review.
const affectedTasks = '5c9ce87412810e0a86ef86c6a2a8f5e50b8ffe2c186fe8da1dc9e9b0c961b890'

export function normalizeSnapshot(name, raw) {
  if (name !== 'tasks' || createHash('sha256').update(raw).digest('hex') !== affectedTasks) return raw
  const tasks = JSON.parse(raw)
  const entry = tasks.image_to_text
  const starter = entry.starter
  const loader = starter.nodes.find((n) => n.operation.operationId === 'model.load')
  const field = loader.node.params.model
  const output = loader.operation.ports.find((p) => p.direction === 'output' && p.name === 'model')
  if (
    !entry.unbound ||
    !output ||
    field.display !== 'output' ||
    !loader.node.params.model_id.required ||
    !starter.edges.some(
      (e) =>
        e.source === 'model.load' &&
        e.sourceHandle === 'model' &&
        e.target === 'image.caption' &&
        e.targetHandle === 'model',
    )
  )
    throw new Error('Review the image caption starter before building the browser editor.')

  delete field.value
  delete field.default
  delete field.required
  starter.requiredInputs = starter.requiredInputs.filter(
    (r) => !(r.operationId === 'model.load' && r.field === 'model'),
  )
  return Buffer.from(JSON.stringify(tasks))
}
