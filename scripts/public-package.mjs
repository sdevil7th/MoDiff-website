// Package an audited five-workflow build without publishing it. Never copy the
// source checkout, a credentials file or a previous deployment into the output.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, extname, join, relative, resolve, sep } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { gzipSync } from 'node:zlib'
import { pageHeaders, sharedHeaders, studioHeaders } from './headers.ts'
import { audit } from './release.mjs'

const readme = `---
title: MoDiff Web
emoji: 🎨
colorFrom: yellow
colorTo: gray
sdk: static
app_file: index.html
fullWidth: true
short_description: Build visual workflows and run AI models in your browser.
tags:
  - webgpu
  - transformers.js
  - diffusers.js
  - on-device
  - image-to-text
  - text-to-image
  - text-to-video
  - text-to-audio
models:
  - onnx-community/depth-anything-v2-small
  - HuggingFaceTB/SmolVLM-256M-Instruct
  - prism-ml/bonsai-image-ternary-4B-mlx-2bit
  - Wan-AI/Wan2.1-T2V-1.3B-Diffusers
  - ACE-Music/acestep-v15-xl-turbo-diffusers
---

# MoDiff Web

[Open MoDiff Web](https://modiff.sourav-das.in/) · [Open this Space in a full tab](https://sourav-das-modiff.static.hf.space/) · [Desktop MoDiff](https://github.com/sdevil7th/MoDiff)

Explore the visual editor and run models locally without a MoDiff account.
This Space serves the app. Your browser runs the models on your device.

Try **Studio → New → Runs in browser → Depth estimation** with a PNG.
Review the download size before choosing **Run on device**. Depth and
captioning run on the CPU. Image, video and music generation need a
compatible WebGPU device and can download several gigabytes. A current
desktop version of Chrome is recommended.

Some Linux browsers cannot access a hardware WebGPU adapter, including
Chrome 159 on the tested AMD Radeon 8060S. Keep default graphics settings.
Depth, captioning and workflow editing still work on that machine.

For a quicker video draft, select **Fast video preview** when you review the
run. It can change motion and detail. Leave it off for the standard render.

Model files come from Hugging Face. Each site and browser profile has its own
model cache, drafts and library. Export drafts and save results before changing
sites. Some browsers restrict storage inside embedded apps. In that case, open
the Space in a full tab.

Created using Bonsai Image by Prism ML. See [credits and licenses](https://sourav-das-modiff.static.hf.space/notices.txt).
`
const mime = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.wasm': 'application/wasm',
  '.json': 'application/json',
  '.xml': 'application/xml',
  '.txt': 'text/plain',
  '.md': 'text/plain',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.bin': 'application/octet-stream',
}
const csp = 'Content-Security-Policy'
const digest = (buffer) => createHash('sha256').update(buffer).digest('hex')
const frame = { 'X-Frame-Options': 'SAMEORIGIN' }

function netlifyConfig(files) {
  const rules = new Map()
  const add = (path, values) => rules.set(path, { ...rules.get(path), ...values })
  add('/*', { ...sharedHeaders, ...frame })
  // Netlify merges matching policies. Avoid a global CSP overlapping Studio.
  const page = { [csp]: pageHeaders[csp] }
  add('/', page)
  add('/404', page)
  for (const file of files) {
    const path = '/' + file.path
    const root = file.path.split('/')[0]
    if (root === file.path) add(path, page)
    else {
      const scope = { [csp]: root === 'studio' ? studioHeaders[csp] : pageHeaders[csp] }
      add('/' + root, scope)
      add('/' + root + '/*', scope)
    }
    if (file.part) {
      add(path, {
        'Content-Type': file.type,
        'X-MoDiff-Part': file.part,
        'X-MoDiff-SHA256': file.sha256,
      })
    }
  }
  return Array.from(rules, ([path, values]) => [
    path,
    ...Object.entries(values).map(([name, value]) => '  ' + name + ': ' + value),
    '',
  ].join('\n')).join('\n')
}

// Static Spaces redirect large images and Studio catalogs to the HF file CDN.
// Only the Space's CSP meta tag changes. The audited application code and the
// Netlify release retain their original bytes.
function spaceHtml(data, studio) {
  const html = data.toString()
  const meta = /<meta http-equiv="Content-Security-Policy" content="([^"]+)">/.exec(html)
  const policy = (studio ? studioHeaders : pageHeaders)[csp].replace("; frame-ancestors 'self'", '')
  assert(meta && (html.indexOf('<script') < 0 || meta.index < html.indexOf('<script')), 'Missing early policy')
  // Studio's default-src 'none' also denies objects in the older editor shell.
  assert(meta[1] === policy || (studio && meta[1] === policy.replace("; object-src 'none'", '')), 'Unexpected policy')
  let next = meta[1].replace("img-src 'self'", "img-src 'self' https://*.cdn.hf.co")
  if (studio) next = next.replace("connect-src 'self';", "connect-src 'self' https://*.cdn.hf.co;")
  return Buffer.from(html.replace(meta[0], meta[0].replace(meta[1], next)))
}

function contents(manifest) {
  const payload = new Map()
  const files = []
  const spaceFiles = []
  function add(file, bytes) {
    files.push(file)
    payload.set('netlify/' + file.path, bytes)
    if (file.type === 'text/html') {
      bytes = spaceHtml(bytes, file.path === 'studio/index.html')
      spaceFiles.push({ ...file, bytes: bytes.length, sha256: digest(bytes) })
    } else spaceFiles.push(file)
    payload.set('space/' + file.path, bytes)
  }
  for (const file of manifest.files) {
    // _headers is a host directive, never a web asset.
    if (file.path === '_headers') continue
    const type = file.path === 'studio/LICENSE' ? 'text/plain' : mime[extname(file.path)]
    assert(type, 'Unknown public MIME type')
    const data = readFileSync(join('dist', file.path))
    assert.equal(digest(data), file.sha256, 'Release changed during packaging')
    add({ ...file, type }, data)
    if (type !== 'application/wasm') continue
    assert.equal(file.sha256, '06ba057753da3847e4c24f02d91ab133455b0817c69a44993a9a53a2146df9e3')
    const packed = gzipSync(data, { level: 9 })
    // RFC 1952 OS=unknown keeps Windows, Linux and macOS part hashes identical.
    packed[9] = 255
    const size = 256 * 1024
    const count = Math.ceil(packed.length / size)
    assert(count <= 32)
    const hashes = []
    for (let i = 0; i < count; i++) {
      const bytes = packed.subarray(i * size, (i + 1) * size)
      hashes.push(digest(bytes))
      add({
        path: file.path + '.part/' + i,
        type: 'application/octet-stream',
        bytes: bytes.length,
        sha256: hashes[i],
        part: i + '/' + count,
      }, bytes)
    }
    // Static Spaces cannot set per-file HTTP headers. Both hosts serve the
    // same metadata and the worker independently pins the executable bytes.
    const info = Buffer.from(JSON.stringify(hashes) + '\n')
    add({
      path: file.path + '.part/manifest.json',
      type: 'application/json',
      bytes: info.length,
      sha256: digest(info),
    }, info)
  }
  const details = { build: manifest.build, files, spaceFiles }
  payload.set('netlify/_headers', Buffer.from(netlifyConfig(files)))
  payload.set('space/README.md', Buffer.from(readme))
  // Loopback QA tools are siblings of the two deployable trees.
  payload.set('release.json', Buffer.from(JSON.stringify(details) + '\n'))
  payload.set('server.mjs', readFileSync(new URL('./public-server.mjs', import.meta.url)))
  return payload
}

function directory(name, verify) {
  const parts = relative(process.cwd(), resolve(name)).split(sep)
  assert(parts[0] === 'output' && parts.length >= 2 && parts.every((p) => /^[\w-][\w.-]*$/.test(p)),
    'Use an isolated package directory under output/')
  let path = '.'
  let fresh = false
  for (const part of parts) {
    path = join(path, part)
    fresh = !lstatSync(path, { throwIfNoEntry: false })
    if (!verify && fresh) mkdirSync(path)
    assert(lstatSync(path).isDirectory(), 'Linked public output directory')
  }
  return { path, fresh }
}

export function publicPackage(manifest, output = 'output/public-' + manifest.build, verify = false) {
  assert.equal(manifest.edition, 'invite', 'Only the invite edition can be packaged for public hosting')
  assert(isDeepStrictEqual(audit(), manifest), 'Build differs from the audited manifest')
  const payload = contents(manifest)
  const { path, fresh } = directory(output, verify)
  // Never clean, merge or overwrite an existing release. Re-running on an
  // existing directory is only a verification of its exact paths and bytes.
  if (fresh) {
    for (const [name, bytes] of payload) {
      const target = join(path, name)
      mkdirSync(dirname(target), { recursive: true })
      writeFileSync(target, bytes, { flag: 'wx' })
    }
  }
  const visited = new Set()
  function check(dir) {
    for (const name of readdirSync(join(path, dir))) {
      const local = join(path, dir + name)
      const stat = lstatSync(local)
      if (stat.isDirectory()) {
        check(dir + name + '/')
      } else {
        assert(stat.isFile() && stat.nlink === 1 && payload.has(dir + name), 'Unknown or linked public file')
        assert(readFileSync(local).equals(payload.get(dir + name)), 'Public package mismatch')
        visited.add(dir + name)
      }
    }
  }
  check('')
  assert.equal(visited.size, payload.size, 'Incomplete public release')
  return path
}

if (import.meta.main) {
  const [source, output, ...rest] = process.argv.slice(2)
  assert(source && !rest.length, 'Usage: node scripts/public-package.mjs <manifest.json|--release> [output/path]')
  const reviewed = source === '--release' ? audit() : JSON.parse(readFileSync(source, 'utf8'))
  const path = publicPackage(reviewed, output)
  console.log('Verified public Netlify and Static Space packages', reviewed.build, path)
}
