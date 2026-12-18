import { downloadMessage, DownloadError } from '../src/generation/download.ts'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mediaFetch } from '../src/media/request.ts'
import { mediaResources } from '../src/media/protocol.ts'
import { createModelFetch } from '../src/generation/model-fetch.ts'
import { generationWeights } from '../src/generation/cache.ts'

const range = { headers: { Range: 'bytes=0-7' } }
const cdn = 'https://us.aws.cdn.hf.co/file?signature=private'
const response = (body, start, end = 7, size = 99) =>
  new Response(body, {
    status: 206,
    headers: { 'Content-Range': 'bytes ' + start + '-' + end + '/' + size },
  })
function broken() {
  let first = true
  const res = response(
    new ReadableStream({
      pull(controller) {
        if (first) controller.enqueue(new TextEncoder().encode('abc'))
        else controller.error(new TypeError('Lost connection ' + cdn))
        first = false
      },
    }),
    0,
  )
  return Object.defineProperties(res, { url: { value: cdn }, redirected: { value: true } })
}

for (const task of ['wan', 'ace', 'generate']) {
  test(task + ' recovers a broken body from the next byte and preserves response identity', async (t) => {
    const url = task === 'generate' ? generationWeights[0].url : mediaResources(task).weights[0]
    const { signal } = new AbortController()
    const seen = []
    const network = async (target, options) => {
      assert.equal(String(target), url)
      assert.equal(options.credentials, 'omit')
      seen.push(new Headers(options.headers).get('range'))
      return seen.length === 1 ? broken() : response('defgh', 3)
    }
    t.mock.method(globalThis, 'fetch', network)
    const request = task === 'generate' ? createModelFetch(signal) : mediaFetch(task, signal, network)
    const result = await request(url, range)
    assert.equal(result.url, cdn)
    assert(result.redirected)
    assert.equal(result.status, 206)
    assert.equal(await result.text(), 'abcdefgh')
    assert.deepEqual(seen, ['bytes=0-7', 'bytes=3-7'])
  })
}

const [weight] = mediaResources('wan').weights

test('never splice a changed, shifted or unbounded response', async () => {
  await Promise.all(
    [
      () => response('defgh', 3, 7, 100),
      () => response('defgh', 1, 5),
      () => new Response('defgh'),
      () => response('defghi', 3),
      () => new Response('defgh', { status: 206, headers: { 'Content-Length': '6' } }),
    ].map(async (bad) => {
      let n = 0
      const request = mediaFetch('wan', new AbortController().signal, async () => (++n === 1 ? broken() : bad()))
      const result = await request(weight, range)
      await assert.rejects(result.arrayBuffer(), /unexpected byte range/i)
      assert.equal(n, 2)
    }),
  )
})

test('bounded body retries never expose the CDN or signed URL', async () => {
  let attempts = 0
  const request = mediaFetch('wan', new AbortController().signal, async () => {
    attempts++
    return response(
      new ReadableStream({
        start(c) {
          c.error(new TypeError(cdn))
        },
      }),
      0,
    )
  })
  const result = await request(weight, range)
  await assert.rejects(result.arrayBuffer(), (e) => {
    assert(e instanceof DownloadError)
    assert.match(e.message, /Download interrupted/)
    assert.doesNotMatch(e.message, /https|signature|private/)
    return true
  })
  assert.equal(attempts, 3)
  assert.match(downloadMessage(new DOMException('private', 'QuotaExceededError')), /storage/)
  assert.match(downloadMessage(new TypeError('Failed to fetch ' + cdn)), /connection/)
  assert.equal(downloadMessage(Error('unsupported media type')), undefined)
})

test('abort during backoff prevents another GET and releases the worker', async () => {
  const controller = new AbortController()
  let calls = 0
  const request = mediaFetch('wan', controller.signal, async () => {
    calls++
    return broken()
  })
  const res = await request(weight, range)
  const reader = res.body.getReader()
  assert.equal((await reader.read()).value.length, 3)
  const pending = reader.read()
  await new Promise((resolve) => setImmediate(resolve))
  controller.abort()
  await assert.rejects(pending, { name: 'AbortError' })
  assert.equal(calls, 1)
})

test('short clean EOF resumes with exact requested suffix even with hidden CORS headers', async () => {
  let attempts = 0
  const request = mediaFetch('wan', new AbortController().signal, async (_, opts) => {
    if (!attempts++) return new Response('abc', { status: 206 })
    assert.equal(opts.headers.get('range'), 'bytes=3-7')
    return new Response('defgh', { status: 206 })
  })
  assert.equal(await (await request(weight, range)).text(), 'abcdefgh')
  assert.equal(attempts, 2)
})

test('rate limits stay actionable without requesting the full file', async () => {
  let attempts = 0
  const request = mediaFetch('wan', new AbortController().signal, async () => {
    attempts++
    return new Response(null, { status: 429 })
  })
  await assert.rejects(request(weight, range), /host is busy/)
  assert.equal(attempts, 1)
})

test('stalled model transfers and server failures do not look like GPU failures', async () => {
  const stale = new DOMException('Range 0-8 of ' + cdn + ' stalled 3 times', 'TimeoutError')
  assert.match(downloadMessage(stale), /Download interrupted/)
  assert.doesNotMatch(downloadMessage(stale), /signature|https/)
  for (const [status, pattern, expected] of [
    [500, /host is busy/, 3],
    [416, /byte range/, 1],
  ]) {
    let n = 0
    const request = mediaFetch('wan', new AbortController().signal, async () => {
      n++
      return new Response(null, { status })
    })
    await assert.rejects(request(weight, range), pattern)
    assert.equal(n, expected)
  }
  for (const status of [401, 403, 410]) {
    const request = mediaFetch('wan', new AbortController().signal, async () => new Response(null, { status }))
    assert.equal((await request(weight, range)).status, status)
  }
})
