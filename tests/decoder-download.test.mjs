import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mediaFetch } from '../src/media/request.ts'
import { mediaResources } from '../src/media/protocol.ts'

const options = (range) => ({ headers: { Range: range } })
const tick = () => new Promise(resolve => setImmediate(resolve))
const empty = key => new Map(mediaResources(key).weights.map(url => [url, []]))

test('decoder downloads need a cold public model and explicit denoising progress', async () => {
  const stop = new AbortController()
  const calls = []
  const network = async (url, opts) => {
    calls.push([url, opts.headers.get('range')])
    return new Response(null, { status: 429 })
  }
  const partial = empty('wan')
  partial.values().next().value.push([1, 2])
  for (const [key, reads] of [['wan', partial], ['wan', new Map()], ['ace', undefined], ['qwen', empty('qwen')]]) {
    mediaFetch(key, stop.signal, network, reads).preloadDecoder()
  }
  const get = mediaFetch('wan', stop.signal, network, empty('wan'))
  await tick()
  assert.deepEqual(calls, [])
  get.preloadDecoder()
  get.preloadDecoder()
  await tick()
  assert.equal(calls.length, 2)
  assert(calls.every(([url]) => url === mediaResources('wan').weights.at(-1)))
  await assert.rejects(get(calls[0][0], options(calls[0][1])), /busy/)
  assert.equal(calls.length, 2)
  stop.abort()
})

test('decoder staging shares exact responses and never reports a speculative cache hit', async () => {
  const reads = empty('ace')
  const decoder = mediaResources('ace').weights.at(-1)
  const stop = new AbortController()
  const calls = []
  const get = mediaFetch('ace', stop.signal, async (url, init) => {
    assert.equal(url, decoder)
    assert.equal(init.credentials, 'omit')
    const range = init.headers.get('range')
    calls.push(range)
    if (range !== 'bytes=40536-46679') return new Response(null, { status: 429 })
    const bytes = new Uint8Array(6144).fill(41)
    return new Response(bytes, { status: 206, headers: { 'Content-Range': 'bytes 40536-46679/200000000' } })
  }, reads)
  get.preloadDecoder()
  await tick()
  assert.deepEqual(reads.get(decoder), [])
  const response = await get(decoder, options('bytes=40536-46679'))
  assert.equal(response.status, 206)
  assert.deepEqual(new Uint8Array(await response.arrayBuffer()), new Uint8Array(6144).fill(41))
  assert.equal(calls.filter(r => r === 'bytes=40536-46679').length, 1)
  assert.deepEqual(reads.get(decoder), [[40536,46680]])
  await assert.rejects(get(decoder, options('bytes=40537-46679')), /busy/)
  assert(calls.includes('bytes=40537-46679'))
  stop.abort()
  await assert.rejects(get(decoder, options('bytes=40536-46679')), { name: 'AbortError' })
})

test('expired background transfers fall back to validated demand without masking a malformed response', async () => {
  const decoder = mediaResources('ace').weights.at(-1)
  for (const expired of [true, false]) {
    let calls = 0
    const controller = new AbortController()
    const get = mediaFetch('ace', controller.signal, async (url, init) => {
      if (init.headers.get('range') !== 'bytes=40536-46679') return new Response(null, { status: 429 })
      if (++calls === 1) {
        if (expired) throw new DOMException('Timed out', 'TimeoutError')
        return new Response(null, { status: 206 })
      }
      return new Response(new Uint8Array(6144), { status: 206 })
    }, empty('ace'))
    get.preloadDecoder()
    await tick()
    const demand = get(decoder, options('bytes=40536-46679'))
    if (expired) {
      assert.equal((await (await demand).arrayBuffer()).byteLength, 6144)
      assert.equal(calls, 2)
    } else {
      await assert.rejects(demand, /unexpected byte range/)
      assert.equal(calls, 1)
    }
    controller.abort()
  }
})

test('a timed-out decoder consumer leaves a pending transfer for the next attempt', async () => {
  const decoder = mediaResources('ace').weights.at(-1)
  const lifetime = new AbortController()
  const attempt = new AbortController()
  const held = Promise.withResolvers()
  let calls = 0
  const target = 'bytes=40536-46679'
  const get = mediaFetch('ace', lifetime.signal, async (url, init) => {
    if (init.headers.get('range') !== target) return new Response(null, { status: 429 })
    calls++
    await held.promise
    return new Response(new Uint8Array(6144), { status: 206 })
  }, empty('ace'))
  get.preloadDecoder()
  await tick()
  const first = get(decoder, { ...options(target), signal: attempt.signal })
  attempt.abort()
  const second = get(decoder, options(target))
  held.resolve()
  await assert.rejects(first, { name: 'AbortError' })
  assert.equal((await (await second).arrayBuffer()).byteLength, 6144)
  assert.equal(calls, 1)
  lifetime.abort()
})
