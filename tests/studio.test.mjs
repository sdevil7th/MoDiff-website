import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { brotliDecompressSync } from 'node:zlib'
import test from 'node:test'
import lock from '../scripts/studio/snapshot.json' with { type: 'json' }

test('Studio metadata is pinned, parseable and free of local references and Hub tokens', () => {
  assert.match(lock.revision, /^[a-f0-9]{40}$/)
  assert.match(lock.gallerySource, /^[a-f0-9]{40}$/)
  for (const name of ['nodes', 'catalog', 'tasks', 'operations', 'gallery']) {
    const bytes = readFileSync(new URL('../scripts/studio/' + name + '.json.br', import.meta.url))
    const json = brotliDecompressSync(bytes, { maxOutputLength: 40_000_000 })
    assert.equal(createHash('sha256').update(json).digest('hex'), lock.hashes[name])
    const content = json.toString('utf8')
    const localOrSecret = /(?:[a-z]:\\\\|\/users\/|\/home\/|hf_[a-z0-9]{20}|https?:\/\/127[.]|localhost:)/i
    assert.equal(localOrSecret.test(content), false, 'Review local metadata in ' + name)
    const item = JSON.parse(content)
    if (name === 'nodes') {
      assert.equal(item.instance, 'browser-editor')
      assert.equal(Object.keys(item.nodes).length, 255)
    }
    if (name === 'catalog') assert.equal(item.operationContracts.length, 1121)
    if (name === 'tasks') {
      assert.equal(Object.keys(item).length, 56)
      assert.ok(item.text_to_image.starter.nodes.length)
    }
    if (name === 'operations') assert.equal(Object.keys(item).length, 634)
    if (name === 'gallery') assert.equal(item.examples.length, 213)
  }
})
