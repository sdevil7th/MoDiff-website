import assert from 'node:assert/strict'
import test from 'node:test'
import { createModelFetch } from '../src/generation/model-fetch.ts'
import { MODEL } from '../src/generation/protocol.ts'
import { mediaFetch } from '../src/media/request.ts'
import { mediaResources } from '../src/media/protocol.ts'
import { guardedFetch } from '../src/upscale/request.ts'
import { weights } from '../src/upscale/protocol.ts'
import { checkpointFetch } from '../src/assist/checkpoint.ts'
import { ASSIST_MODELS } from '../src/assist/protocol.ts'

const model = ASSIST_MODELS.depth
const file = (m) => 'https://huggingface.co/' + m.id + '/resolve/' + m.revision + '/config.json'
const secret = 'hf_' + 'a'.repeat(34)
const config = '{\r\n  "model_type": "depth_anything"\r\n}'
function gated(input, status = 401, code = 'GatedRepo') {
  return Object.defineProperty(new Response(null, { status, headers: { 'X-Error-Code': code } }), 'url', {
    value: String(input),
  })
}

function pretendWorker(t, reply = secret) {
  const before = globalThis.self
  const requests = []
  globalThis.self = {
    postMessage(data, { transfer: [port] }) {
      requests.push(data)
      port.postMessage(reply)
      port.close()
    },
  }
  t.after(() => {
    if (before === undefined) delete globalThis.self
    else globalThis.self = before
  })
  return requests
}

test('one explicit Hub challenge per worker and pinned revision, always anonymous first', async (t) => {
  const prompts = pretendWorker(t)
  const requests = []
  const net = async (url, opts) => {
    const auth = new Headers(opts.headers).get('authorization')
    requests.push([String(url), auth])
    if (!auth) return gated(url)
    assert.equal(opts.credentials, 'omit')
    assert.equal(opts.referrerPolicy, 'no-referrer')
    assert.equal(opts.cache, 'no-store')
    return new Response(config)
  }
  t.mock.method(globalThis, 'fetch', net)
  const download = checkpointFetch('depth', () => {})
  const url = file(model)
  const responses = await Promise.all([download(url), download(url)])
  assert.equal(await responses[0].text(), config)
  assert.deepEqual(prompts, [{ type: 'hub-access', repo: model.id }])
  assert.deepEqual(requests, [
    [url, null],
    [url, null],
    [url, 'Bearer ' + secret],
    [url, 'Bearer ' + secret],
  ])
  await checkpointFetch('depth', () => {})(url)
  assert.equal(prompts.length, 2)
})

test('Diffusers downloads preserve ranges while keeping public requests and unrelated files anonymous', async (t) => {
  const prompts = pretendWorker(t)
  const cdn = 'https://us.aws.cdn.hf.co/file?signature=private'
  const pinned = mediaResources('wan')
  const calls = []
  const net = async (url, opts) => {
    const auth = new Headers(opts.headers).get('authorization')
    calls.push([String(url), auth])
    if (String(url) === pinned.configs[0]) return new Response()
    if (!auth || String(url) === cdn) return gated(url, 403)
    assert.equal(opts.headers.get('range'), 'bytes=0-2')
    const res = new Response('123', { status: 206 })
    return Object.defineProperties(res, { redirected: { value: true }, url: { value: cdn } })
  }
  const signal = new AbortController().signal
  t.mock.method(globalThis, 'fetch', net)
  const opts = { headers: { range: 'bytes=0-2' } }
  const media = mediaFetch('wan', signal, net)
  const gen = createModelFetch(signal)
  const upscale = guardedFetch(signal, net)
  for (const [request, url] of [
    [media, pinned.weights[2]],
    [media, pinned.weights[1]],
    [gen, file(MODEL)],
    [upscale, weights],
  ]) {
    assert.equal(await (await request(url, opts)).text(), '123')
    assert.deepEqual(calls.slice(-2), [
      [url, null],
      [url, 'Bearer ' + secret],
    ])
    assert.equal((await request(cdn, opts)).status, 403)
    assert.deepEqual(calls.at(-1), [cdn, null])
    await assert.rejects(request(url, { headers: { authorization: 'injected' } }))
  }
  assert.equal((await media(pinned.configs[0])).status, 200)
  assert.deepEqual(calls.at(-1), [pinned.configs[0], null])
  assert.equal(prompts.length, 4)
})

test('generic denial, redirects, kernels, mutable files and query strings cannot solicit credentials', async (t) => {
  const prompts = pretendWorker(t)
  const signal = new AbortController().signal
  const url = file(MODEL)
  const kernel =
    'https://huggingface.co/kernels/webgpu-kernels/ai.onnx.Add/resolve/5bc559b14fd615111978b4ef3066764a44e1ecc5/metadata.json'
  const media = mediaFetch('wan', signal, async (input) => gated(input))
  assert.equal((await media(kernel)).status, 401)
  for (const res of [
    gated(url, 403, 'AccessDenied'),
    gated(url, 401, 'RepoNotFound'),
    gated(url + '?x=y'),
    Object.defineProperty(gated(url), 'redirected', { value: true }),
  ]) {
    t.mock.method(globalThis, 'fetch', async () => res)
    assert.equal((await createModelFetch(signal)(url)).status, res.status)
  }
  t.mock.method(globalThis, 'fetch', async (input) => gated(input))
  await assert.rejects(createModelFetch(signal)(url.replace(MODEL.revision, 'main')))
  assert.equal((await createModelFetch(signal)(url + '?query=1')).status, 401)
  assert.deepEqual(prompts, [])
})

test('declining a gated download never sends credentials', async (t) => {
  const prompts = pretendWorker(t, null)
  const net = t.mock.method(globalThis, 'fetch', async () => gated(file(model)))
  await assert.rejects(checkpointFetch('depth', () => {})(file(model)), /gated model/i)
  assert.equal(prompts.length, 1)
  assert.equal(net.mock.callCount(), 1)
})

test('failed guest or token responses never expose upstream messages or retry a rejected token', async (t) => {
  pretendWorker(t)
  for (const fail of [
    () => new Response(secret, { status: 403 }),
    () => {
      throw new Error(secret)
    },
  ]) {
    const net = t.mock.method(globalThis, 'fetch', async (url, opts) =>
      new Headers(opts.headers).has('Authorization') ? fail() : gated(url),
    )
    await assert.rejects(createModelFetch(new AbortController().signal)(file(MODEL)), (e) => {
      assert.match(e.message, /Hugging Face/)
      assert(!e.message.includes(secret))
      return true
    })
    assert.equal(net.mock.callCount(), 2)
  }
})

test('timed out dialogs and cancelled workers never authorize a late response', async (t) => {
  const before = globalThis.self
  t.after(() => {
    if (before === undefined) delete globalThis.self
    else globalThis.self = before
  })
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const net = t.mock.method(globalThis, 'fetch', async (url) => gated(url))
  for (const action of ['timeout', 'stop']) {
    const asked = Promise.withResolvers()
    globalThis.self = {
      postMessage(_, { transfer }) {
        asked.resolve(transfer[0])
      },
    }
    const ctrl = new AbortController()
    const operation = createModelFetch(ctrl.signal)(file(MODEL))
    const port = await asked.promise
    if (action === 'timeout') t.mock.timers.tick(300_000)
    else ctrl.abort()
    port.postMessage(secret)
    port.close()
    await assert.rejects(operation, action === 'timeout' ? /cancelled/ : { name: 'AbortError' })
  }
  assert.equal(net.mock.callCount(), 2)
})
