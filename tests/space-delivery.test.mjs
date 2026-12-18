import assert from 'node:assert/strict'
import test from 'node:test'
import { isSpaceAsset, checkRobots } from './space-delivery.mjs'

const site = 'https://sourav-das-modiff.static.hf.space'
const direct = 'https://modiff.sourav-das.in'
const cdn = 'https://us.aws.cdn.hf.co/objects/example'
const path = '/studio/nodes.bin'
const wasm = '/assets/ort-wasm-simd-threaded-test.wasm.part/5'
const assets = new Set([path, wasm, '/index.html'])
const request = (url, parent = null, method = 'GET') => ({
  url: () => url,
  method: () => method,
  redirectedFrom: () => parent,
})

test('only actual package asset redirects are excluded from Space model traffic', () => {
  const source = request(site + path)
  const valid = request(cdn, source)
  assert(isSpaceAsset(valid, assets))
  assert(isSpaceAsset(request(cdn, request(site + wasm)), assets))
  for (const invalid of [
    request(cdn), request(cdn, source, 'POST'), request(cdn, request(site + path, null, 'HEAD')),
    request(cdn, request('https://huggingface.co/example/model/resolve/pin/weights.bin')),
    request(cdn, request(direct + path)), request(cdn, request(site + '/unknown.bin')),
    request(cdn, request(site + '/index.html')), request(cdn, request(site + path + '?source=model')),
    request(cdn, request(site + path, request(direct + path))),
    request('https://cdn.hf.co.invalid/file', source), request('http://us.cdn.hf.co/file', source),
    request('https://us.cdn.hf.co:81/file', source), request('https://test@us.cdn.hf.co/file', source),
  ]) assert(!isSpaceAsset(invalid, assets))
  assert(!isSpaceAsset(valid, null))
})

test('only the Space can replace the packaged crawler policy with the exact host response', () => {
  const deny = Buffer.from('User-agent: *\nDisallow: /\n')
  const allow = Buffer.from('User-agent: *\nAllow: /\n')
  checkRobots(site, deny, deny)
  checkRobots(site, allow, deny)
  checkRobots(direct, deny, deny)
  assert.throws(() => checkRobots(direct, allow, deny))
  assert.throws(() => checkRobots(site, Buffer.from('<html>'), deny))
  assert.throws(() => checkRobots(site, allow, Buffer.from('unknown')))
})
