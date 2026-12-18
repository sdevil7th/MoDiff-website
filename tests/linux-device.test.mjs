import test from 'node:test'
import assert from 'node:assert/strict'
import { checkDevice } from '../src/generation/device.ts'

function browser(t, userAgent, gpu, worker = class {}) {
  const globals = { isSecureContext: true, Worker: worker, navigator: { userAgent, gpu } }
  for (const [key, value] of Object.entries(globals)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key)
    Object.defineProperty(globalThis, key, { configurable: true, value })
    t.after(() => {
      if (original) Object.defineProperty(globalThis, key, original)
      else delete globalThis[key]
    })
  }
}

const linux = 'Mozilla/5.0 (X11; Linux x86_64) '
const firefox = linux + 'Gecko/20100101 Firefox/161.0'
const chrome = linux + 'Chrome/159.0.0.0 Safari/537.36'

test('Linux Firefox without a WebGPU API offers a usable next step', async (t) => {
  browser(t, firefox, undefined)
  const result = await checkDevice()
  assert.equal(result.ok, false)
  assert.match(result.reason, /Linux browser.*WebGPU/)
  assert.match(result.reason, /CPU tools.*export/i)
  assert.doesNotMatch(result.reason, /Edge|Chrome|driver/)
})

test('Linux worker failures do not suggest a tool that requires workers', async (t) => {
  browser(t, chrome, {}, null)
  const result = await checkDevice()
  assert.equal(result.ok, false)
  assert.match(result.reason, /workers.*export/i)
  assert.doesNotMatch(result.reason, /CPU tools/)
})

test('Linux distinguishes no adapter, software fallback and a rejected request in both contexts', async (t) => {
  const requests = []
  let devices = 0
  let response
  browser(t, chrome, {
    async requestAdapter(options) {
      requests.push(options)
      if (response instanceof Error) throw response
      if (!response) return null
      return {
        ...response,
        requestDevice() {
          devices++
        },
      }
    },
  })
  for (const [value, expected] of [
    [null, /No hardware WebGPU adapter/],
    [{ info: { isFallbackAdapter: true } }, /fallback WebGPU adapter/],
    [{ isFallbackAdapter: true }, /fallback WebGPU adapter/],
    [Error('driver or private details'), /WebGPU adapter request failed/],
  ]) {
    response = value
    for (const compute of [false, true]) {
      const status = await checkDevice({ compute })
      assert.equal(status.ok, false)
      assert.match(status.reason, expected)
      assert.match(status.reason, /default graphics settings.*CPU tools.*export/i)
      assert.doesNotMatch(status.reason, /private details|reset|driver/)
    }
  }
  assert.deepEqual(requests, Array(8).fill({ powerPreference: 'high-performance' }))
  assert.equal(devices, 0)
})

test('Linux checks are repeatable and accept a core adapter after an earlier failure', async (t) => {
  let adapter = null
  browser(t, chrome, { requestAdapter: async () => adapter })
  assert.equal((await checkDevice()).ok, false)
  adapter = {
    info: { vendor: 'amd', architecture: 'rdna-3', isFallbackAdapter: false },
    features: new Set(['core-features-and-limits']),
  }
  assert.deepEqual(await checkDevice(), { ok: true })
})

test('Android Chrome stays on the mobile path even with Linux in the user agent', async (t) => {
  browser(t, 'Mozilla/5.0 (Linux; Android 15) Chrome/159.0.0.0', { requestAdapter: async () => null })
  const status = await checkDevice()
  assert.equal(status.ok, false)
  assert.doesNotMatch(status.reason, /Linux|desktop/)
})
