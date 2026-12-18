import assert from 'node:assert/strict'
import { ASSIST_MODELS, cacheName, partSize } from '../src/assist/protocol.ts'

// No writes to browser storage. Prove the bytes saved at Stop are unchanged
// after restarting, then measure the actual response to each ONNX request.
export async function assistRecovery(context, page, report, interrupted) {
  const model = ASSIST_MODELS[report.task]
  const cache = cacheName(report.task)
  const root = 'https://huggingface.co/' + model.id + '/resolve/' + model.revision + '/'
  const files = Object.keys(model.sha256).filter((f) => f.endsWith('.onnx'))
  const inspect = () =>
    page.evaluate(
      async ({ cache, files, root }) => {
        if (!(await caches.has(cache))) return []
        const store = await caches.open(cache)
        const saved = []
        for (const { url } of await store.keys()) {
          const [name, offset] = url.slice(root.length).split('?modiff-part=')
          if (!url.startsWith(root) || !files.includes(name)) continue
          const data = await (await store.match(url)).arrayBuffer()
          saved.push({
            name,
            offset: offset === undefined ? -1 : Number(offset),
            bytes: data.byteLength,
            hash: new Uint8Array(await crypto.subtle.digest('SHA-256', data)).toHex(),
          })
        }
        return saved.sort((a, b) => a.name.localeCompare(b.name) || a.offset - b.offset)
      },
      { cache, files, root },
    )
  const before = await inspect()
  assert.deepEqual(before, interrupted?.recovery?.saved ?? [])
  const responses = []
  context.on('response', (response) => {
    const r = response.request()
    if (r.method() !== 'GET' || ![200, 206].includes(response.status())) return
    let first = r
    while (first.redirectedFrom()) first = first.redirectedFrom()
    const name = first.url().slice(root.length)
    if (first.url().startsWith(root) && files.includes(name))
      responses.push({
        name,
        range: first.headers().range,
        status: response.status(),
        contentRange: response.headers()['content-range'],
      })
  })
  return {
    async stop(review) {
      // Poll across the Playwright boundary. An unresolved Promise is
      // truthy and cannot establish that a CacheStorage write committed.
      const deadline = Date.now() + 240000
      for (;;) {
        const saved = await page.evaluate(
          async (cache) =>
            (await caches.has(cache)) &&
            (await (await caches.open(cache)).keys()).some((r) => r.url.endsWith('?modiff-part=0')),
          cache,
        )
        if (saved === true) break
        assert(Date.now() < deadline, 'No persisted ONNX prefix')
        if (await review.getByRole('alert').isVisible()) throw Error('Run failed before saving a part.')
        await new Promise((resolve) => setTimeout(resolve, 35))
      }
      console.log('Confirmed a persisted CPU checkpoint')
      await review.getByRole('button', { name: 'Stop', exact: true }).click()
    },
    async finish() {
      const after = await inspect()
      const saved = interrupted ? before : after
      assert(saved.some((part) => part.offset === 0))
      let persistedBytes = 0
      for (const name of files) {
        let offset = 0
        const parts = saved.filter((c) => c.name === name)
        for (const p of parts) {
          if (p.offset === -1) {
            assert.equal(p.hash, model.sha256[name])
            assert.equal(parts.length, 1)
          } else {
            assert.equal(p.offset, offset)
            assert.equal(p.bytes, partSize)
          }
          offset += p.bytes
        }
        persistedBytes += offset
        if (!interrupted) continue
        const requests = responses.filter((r) => r.name === name)
        if (parts[0]?.offset === -1) assert.equal(requests.length, 0)
        else {
          assert.equal(requests.length, 1)
          const request = requests[0]
          assert.equal(request.status, offset ? 206 : 200)
          assert.equal(request.range, offset ? 'bytes=' + offset + '-' : undefined)
          if (request.contentRange) assert(request.contentRange.startsWith('bytes ' + offset + '-'))
        }
        const final = after.filter((c) => c.name === name)
        assert.equal(final.length, 1)
        assert.equal(final[0].offset, -1)
        assert.equal(final[0].hash, model.sha256[name])
      }
      const recovery = { saved, persistedBytes, responses }
      if (interrupted) {
        const completedBytes = after.reduce((a, b) => a + b.bytes, 0)
        assert(completedBytes > persistedBytes)
        recovery.reusedBytes = persistedBytes
        recovery.completedBytes = completedBytes
        recovery.repeatedBytes = 0
        recovery.tensorBytes = completedBytes - persistedBytes
      }
      report.recovery = recovery
    },
  }
}
