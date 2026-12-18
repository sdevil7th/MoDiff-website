// Development-only proof for Bonsai, Wan and ACE. Coordinates are always
// [pinned file index, first byte, exclusive end]. Never serialize CDN URLs.
import assert from 'node:assert/strict'
import { generationWeights } from '../src/generation/cache.ts'
import { mediaResources } from '../src/media/protocol.ts'

// Count distinct committed bytes even if a direct read overlaps a batch.
export function mergeRanges(ranges) {
  const merged = []
  const ordered = [...ranges].sort(([i, a], [j, b]) => i - j || a - b)
  for (const [file, start, end] of ordered) {
    assert([file, start, end].every(Number.isSafeInteger) && file >= 0 && start >= 0 && end > start)
    const last = merged.at(-1)
    if (last && last[0] === file && last[2] >= start) last[2] = Math.max(end, last[2])
    else merged.push([file, start, end])
  }
  return merged
}
const length = (ranges) => ranges.reduce((sum, [, start, end]) => sum + end - start, 0)

async function inspect(page, task, weights, verify = false) {
  const { chunks, headers } = await page.evaluate(
    async ({ task, weights, verify }) => {
      const result = (req) =>
        new Promise((resolve, reject) => {
          req.onsuccess = () => resolve(req.result)
          req.onerror = () => reject(req.error)
        })
      const dbs = await indexedDB.databases()
      const chunks = [],
        headers = weights.map(() => 0)
      for (const [file, url] of weights.entries()) {
        const dbName =
          task === 'generate'
            ? 'bonsai-image-v1'
            : url.endsWith('.gguf')
              ? 'gguf-cache-v1'
              : 'safetensors-cache-v1'
        if (!dbs.some((db) => db.name === dbName)) continue
        const open = indexedDB.open(dbName)
        open.onupgradeneeded = () => open.transaction.abort()
        const db = await result(open)
        try {
          const read = (store) => db.transaction(store, 'readonly').objectStore(store)
          const meta = await result(read('meta').get(url))
          const range = IDBKeyRange.bound([url], [url, [], []])
          const keys = await result(read('chunks').getAllKeys(range, 8192))
          if (keys.length === 8192) throw Error('Too many cached ranges')
          if (meta) headers[file] = meta.headerBytes?.byteLength ?? meta.dataStart
          for (const key of keys) {
            const [, start, end] = key
            if (!Number.isSafeInteger(meta?.size) || end > meta.size || !headers[file])
              throw Error('Missing or invalid weight metadata')
            const chunk = [file, start, end]
            // Compare actual cached payloads across Chrome restarts. Read
            // sequentially so Chrome only materializes a single Blob at once.
            if (verify) {
              const load = async () => {
                const raw = await result(read('chunks').get(key))
                return raw instanceof Blob ? raw.arrayBuffer() : raw
              }
              const data = await load().catch(load)
              if (data.byteLength !== end - start) throw Error('Invalid cached weight length')
              chunk.push(new Uint8Array(await crypto.subtle.digest('SHA-256', data)).toHex())
            }
            chunks.push(chunk)
          }
        } finally {
          db.close()
        }
      }
      return { chunks, headers }
    },
    { task, weights, verify },
  )
  const spans = mergeRanges(chunks)
  return { chunks, headers, spans, persistedBytes: length(spans) }
}

// Call on the dev origin after the ordinary network guard has been installed.
// Keep consent checks and UI/output assertions in the existing live drivers.
export async function gpuRecovery(context, page, report, interrupted) {
  const { task } = report
  assert(['wan', 'ace', 'generate'].includes(task))
  assert.equal(new URL(page.url()).origin, 'http://127.0.0.1:5174')
  const weights = task === 'generate' ? generationWeights.map((w) => w.url) : mediaResources(task).weights
  const initial = await inspect(page, task, weights, true)
  if (interrupted) {
    assert.equal(interrupted.task, task)
    assert(report.series && interrupted.series === report.series)
    assert(interrupted.recovery.blockedRequests > 0 && interrupted.recovery.persistedBytes >= 320_000_000)
    // If a second interruption took place, the cache may have grown.
    const found = new Set(initial.chunks.map((c) => JSON.stringify(c)))
    for (const c of interrupted.recovery.chunks) assert(found.has(JSON.stringify(c)), 'Cached bytes changed')
    assert(initial.persistedBytes >= interrupted.recovery.persistedBytes)
  } else assert.equal(initial.persistedBytes, 0)

  const audit = { blockedRequests: 0, ranges: [], repeatedBytes: 0, metadataBytes: 0, tensorBytes: 0 }
  report.recovery = audit
  const sources = new Map(weights.map((url, index) => [url, index]))
  const original = (request) => {
    while (request.redirectedFrom()) request = request.redirectedFrom()
    return request
  }
  // The loader can reuse a signed destination after the first redirect.
  context.on('response', (response) => {
    const req = response.request()
    const file = sources.get(original(req).url())
    if (file !== undefined && req.redirectedFrom()) sources.set(req.url(), file)
  })
  const pending = []
  context.on('requestfinished', (req) => {
    const first = original(req)
    const file = sources.get(first.url())
    if (file === undefined || first.method() !== 'GET') return
    pending.push(
      (async () => {
        const res = await req.response()
        if (![200, 206].includes(res?.status())) return
        assert.equal(res.status(), 206)
        const match = /^bytes=(\d+)-(\d+)$/.exec(first.headers().range)
        assert(match, 'Unmeasured model range')
        const start = Number(match[1]),
          end = Number(match[2]) + 1
        const range = res.headers()['content-range']
        if (range) assert(range.startsWith('bytes ' + start + '-' + (end - 1) + '/'))
        audit.ranges.push([file, start, end])
      })().catch(() => report.unmeasured++),
    )
  })
  await context.route('**/*', async (route) => {
    const req = route.request()
    const file = sources.get(original(req).url())
    if (file === undefined || req.method() !== 'GET') return route.fallback()
    if (!interrupted && report.weightBytes >= 450_000_000) {
      audit.blockedRequests++
      return route.abort('internetdisconnected')
    }
    // Include aborted requests in this check. A failed duplicate GET
    // should not pass merely because it never reached requestfinished.
    if (interrupted) {
      const match = /^bytes=(\d+)-(\d+)$/.exec(req.headers().range)
      if (!match) report.unmeasured++
      else
        for (const [i, a, b] of initial.spans)
          if (i === file) audit.repeatedBytes += Math.max(0, Math.min(b, +match[2] + 1) - Math.max(a, +match[1]))
    }
    return route.fallback()
  })
  return {
    initialBytes: initial.persistedBytes,
    async finish() {
      await Promise.all(pending)
      assert.equal(report.unmeasured, 0)
      assert.equal(audit.ranges.length, report.weightGets + (report.probes ?? report.rangeProbes))
      const final = await inspect(page, task, weights, !interrupted)
      const partial = interrupted ? initial : final
      Object.assign(audit, partial)
      assert(partial.persistedBytes >= 320_000_000, 'No substantial committed partial model')
      assert.equal(audit.repeatedBytes, 0, 'Requested a range already in the partial model')
      const supplied = mergeRanges([...initial.spans, ...audit.ranges])
      for (const [file, start, end] of final.spans)
        assert(
          supplied.some(([i, a, b]) => file === i && a <= start && b >= end),
          'Unaccounted tensor',
        )
      // Count opening probes (up to 256 KiB for safetensors, a growing
      // contiguous buffer for GGUF) separately from later tensor reads.
      const probeEnd = weights.map(() => 0)
      for (const [file, start, end] of audit.ranges) {
        const limit = final.headers[file]
        const prefix = start === probeEnd[file] && start < limit
        const opening = prefix && (end <= limit || (start === 0 && end <= 262144))
        if (opening || (start === 0 && end === 1)) {
          audit.metadataBytes += end - start
          if (end > 1) probeEnd[file] = end
        } else audit.tensorBytes += end - start
        assert(!initial.spans.some(([i, a, b]) => file === i && start < b && end > a), 'Repeated 206')
      }
      if (!interrupted) assert(audit.blockedRequests > 0)
      else {
        for (const [file, start, end] of initial.spans)
          assert(
            final.spans.some(([i, a, b]) => file === i && a <= start && b >= end),
            'Lost a cached range',
          )
        audit.reusedBytes = initial.persistedBytes
        audit.completedBytes = final.persistedBytes
        assert(audit.completedBytes > audit.reusedBytes && audit.tensorBytes > 0)
      }
    },
  }
}
