// Anonymous post-deployment audit. Accept target names only, never arbitrary
// URLs, cookies, headers or tokens. Redirects must stay on the original site.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { setTimeout as wait } from 'node:timers/promises'
import { gunzipSync } from 'node:zlib'
import { pageHeaders, studioHeaders } from '../scripts/headers.ts'

const [target, option, ...extra] = process.argv.slice(2)
const space = target === 'space'
const origin = space ? 'https://sourav-das-modiff.static.hf.space'
  : target === 'netlify' ? 'https://modiff.sourav-das.in'
  : /^[a-f0-9]{24}$/.test(target) ? 'https://' + target + '--modiff-web-beta.netlify.app' : null
if (!origin || extra.length || (option !== undefined && option !== '--all')) {
  console.error('Usage: node tests/public-live.mjs <netlify|space|24-hex-deploy-id> [--all]')
  process.exit(1)
}

const digest = (bytes) => createHash('sha256').update(bytes).digest('hex')
const report = { origin, platform: process.platform, checked: 0, exact: 0, redirects: 0, retries: 0, issues: [] }
const issue = (path, reason, details) => {
  report.issues.push({ path, reason, ...details })
}
const redirects = new Set([301, 302, 303, 307, 308])

async function fetchBytes(path, aliases, limit) {
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) {
      report.retries++
      await wait(1000 * attempt)
    }
    let url = new URL(origin + path)
    try {
      for (let depth = 0; depth <= 2; depth++) {
        const response = await fetch(url, {
          credentials: 'omit',
          redirect: 'manual',
          referrerPolicy: 'no-referrer',
          signal: AbortSignal.timeout(90000),
        })
        const { headers, status } = response
        if (headers.has('www-authenticate') || status === 401 || status === 403) {
          await response.body?.cancel()
          return issue(path, 'Access denied or authentication challenge', { status })
        }
        if (redirects.has(status)) {
          await response.body?.cancel()
          const next = URL.parse(headers.get('location') || '', url)
          if (!next || next.username || next.password || next.origin !== origin || next.search || next.hash ||
              !aliases.includes(next.pathname) || depth === 2)
            return issue(path, 'Unexpected redirect', { status })
          report.redirects++
          url = next
          continue
        }
        if (status !== 200) {
          await response.body?.cancel()
          if (attempt < 2 && (status === 408 || status === 429 || status >= 500)) break
          return issue(path, 'Expected a public file', { status })
        }
        const chunks = []
        let count = 0
        for await (const chunk of response.body) {
          count += chunk.length
          if (count > limit) return issue(path, 'Oversized response')
          chunks.push(chunk)
        }
        return { headers, bytes: Buffer.concat(chunks) }
      }
    } catch {
      // Network diagnostics and redirect headers can include sensitive values.
      if (attempt === 2) return issue(path, 'Transfer interrupted')
    }
  }
}

function checkHeaders(path, file, headers) {
  if (!space) {
    const policy = file.path.startsWith('studio/') ? studioHeaders : pageHeaders
    for (const [key, value] of Object.entries({ ...policy, 'X-Frame-Options': 'SAMEORIGIN' })) {
      const actual = headers.get(key)
      if (actual !== value && !(key === 'X-Robots-Tag' && actual?.split(/,\s*/).every((v) => v === value)))
        issue(path, 'Missing or changed ' + key)
    }
  }
  const type = headers.get('content-type')?.split(';')[0].trim().toLowerCase()
  if (file.type === 'text/javascript') {
    if (!['text/javascript', 'application/javascript', 'application/x-javascript'].includes(type))
      issue(path, 'Invalid JavaScript MIME type')
  } else if (['text/html', 'text/css', 'application/wasm', 'application/json'].includes(file.type)) {
    if (file.type !== type) issue(path, 'Expected ' + file.type)
  } else if (type === 'text/html') issue(path, 'Received HTML for an asset')
  if (file.part && !space) {
    if (type !== 'application/octet-stream') issue(path, 'Incorrect WASM part MIME type')
    if (headers.get('x-modiff-part') !== file.part || headers.get('x-modiff-sha256') !== file.sha256)
      issue(path, 'Incorrect WASM part headers')
  }
}

async function run() {
  const release = JSON.parse(readFileSync('output/production/release.json', 'utf8'))
  if (!/^[a-f0-9]{64}$/.test(release.build)) throw Error()
  report.build = release.build
  const jobs = []
  const runtime = release.files.find((file) => file.type === 'application/wasm')
  const prefix = runtime.path + '.part/'
  const parts = release.files.filter((file) => file.part)
  const downloaded = new Map()
  const sample = /^(?:assets\/|studio\/(?:offline\.|assets\/index\.|\w+\.bin$)|notices\.txt$|robots\.txt$)/
  for (const file of release.files) {
    if (!/^[\w.-]+(?:\/[\w.-]+)*$/.test(file.path) || file.path.includes('..') ||
        !Number.isSafeInteger(file.bytes) || file.bytes < 1 || file.bytes > 20_000_000) throw Error()
    if (!option && file.type !== 'text/html' && !sample.test(file.path)) continue
    const path = '/' + file.path
    const aliases = [path]
    if (path.endsWith('/index.html')) {
      const directory = path.slice(0, -'index.html'.length)
      aliases.push(directory)
      if (directory !== '/') aliases.push(directory.slice(0, -1))
    } else if (path === '/404.html') aliases.push('/404')
    for (const route of path === '/404.html' ? [path] : aliases) {
      jobs.push(async () => {
        const result = await fetchBytes(route, aliases, file.bytes + 256 * 1024)
        if (!result) return
        report.checked++
        const { headers, bytes } = result
        checkHeaders(route, file, headers)
        const hash = digest(bytes)
        if (hash !== file.sha256 || bytes.length !== file.bytes) {
          const details = { bytes: bytes.length, sha256: hash }
          if (space && file.type === 'text/html') {
            const local = readFileSync('output/production/space/' + file.path)
            let start = 0
            while (start < local.length && local[start] === bytes[start]) start++
            details.firstDifference = start
            details.metaPolicy = bytes.includes('<meta http-equiv="Content-Security-Policy"')
            return issue(route, 'Review hosted HTML changes before accepting this release', details)
          }
          return issue(route, 'Release bytes differ', details)
        }
        report.exact++
        if (file.path.startsWith(prefix)) downloaded.set(file.path, bytes)
      })
    }
  }
  for (let i = 0; i < jobs.length; i += 4) {
    await Promise.all(jobs.slice(i, i + 4).map((job) => job()))
    if (report.issues.some((info) => info.status === 401 || info.status === 403) ||
        report.issues.length > 40 || !report.checked) return
  }
  const list = downloaded.get(prefix + 'manifest.json')
  if (!list || downloaded.size !== parts.length + 1) return issue('/' + prefix, 'Incomplete runtime')
  const hashes = JSON.parse(list)
  if (parts.length !== 15 || !Array.isArray(hashes) || hashes.length !== parts.length ||
      parts.some((file, i) => file.sha256 !== hashes[i] || file.path !== prefix + i))
    return issue('/' + prefix, 'Invalid runtime metadata')
  const compressed = Buffer.concat(parts.map((file) => downloaded.get(file.path)))
  const bytes = gunzipSync(compressed, { maxOutputLength: 14_264_838 })
  report.runtime = { parts: hashes.length, bytes: bytes.length, sha256: digest(bytes) }
  if (report.runtime.sha256 !== runtime.sha256 ||
      report.runtime.sha256 !== '06ba057753da3847e4c24f02d91ab133455b0817c69a44993a9a53a2146df9e3')
    issue('/' + prefix, 'Unrecognized executable runtime')
}

try {
  await run()
} catch {
  issue('/', 'Unable to validate the public package or runtime')
}
console.log(JSON.stringify(report))
if (report.issues.length) process.exitCode = 1
