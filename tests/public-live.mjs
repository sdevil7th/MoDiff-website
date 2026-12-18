// Anonymous post-deployment audit. Accept target names only, never arbitrary
// URLs, cookies, headers or tokens. Only the Space's binary assets may make
// one final anonymous hop to a signed Hugging Face delivery URL.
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
const report = {
  origin, platform: process.platform, checked: 0, exact: 0, reviewedHtml: 0,
  redirects: 0, cdnRedirects: 0, retries: 0, hostOverrides: [], issues: [],
}
const issue = (path, reason, details) => {
  report.issues.push({ path, reason, ...details })
}
const redirects = new Set([301, 302, 303, 307, 308])

const socialImage = 'https://cdn-thumbnails.huggingface.co/social-thumbnails/spaces/sourav-das/MoDiff.png'
const socialTags =
  '<meta property="og:title" content="MoDiff Web">' +
  '<meta property="og:description" content="Build visual workflows and run AI models in your browser.">' +
  '<meta property="og:image" content="' + socialImage + '">' +
  '<meta name="twitter:card" content="summary_large_image">' +
  '<meta name="twitter:image" content="' + socialImage + '">'

// Static Spaces adds these two blocks inside <head>. Use a one-byte mapping
// to preserve every other byte, including malformed UTF-8 and line endings.
function reviewedSpaceHtml(bytes, file) {
  const raw = bytes.toString('latin1')
  const start = raw.indexOf('<head>')
  const end = raw.indexOf('</head>')
  if (start < 0 || end <= start) return false
  const afterHead = start + '<head>'.length
  const creator = /^<script>window\.huggingface=\{variables:\{"SPACE_CREATOR_USER_ID":"[0-9a-f]{24}"\}\};<\/script>/
    .exec(raw.slice(afterHead, end))
  if (!creator || !raw.slice(afterHead, end).endsWith(socialTags)) return false
  const original = Buffer.concat([
    bytes.subarray(0, afterHead),
    bytes.subarray(afterHead + creator[0].length, end - socialTags.length),
    bytes.subarray(end),
  ])
  return original.length === file.bytes && digest(original) === file.sha256
}

function signedSpaceAsset(file, next) {
  if (!space || !(file.part || /\.(?:bin|wasm|png|webp)$/.test(file.path))) return false
  if (next.protocol !== 'https:' || next.port || !/^(?:[a-z0-9-]+\.)+cdn\.hf\.co$/.test(next.hostname) ||
      next.pathname === '/') return false
  const query = next.searchParams
  return Boolean(
    (query.get('Signature') && query.get('Key-Pair-Id') && (query.get('Expires') || query.get('Policy'))) ||
    (/^[a-f0-9]{64}$/.test(query.get('X-Amz-Signature') || '') && query.get('X-Amz-Credential') && query.get('X-Amz-Expires'))
  )
}

async function fetchBytes(path, aliases, file) {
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
          const location = headers.get('location')
          const next = location && URL.parse(location, url)
          if (!next || next.username || next.password || next.hash || depth === 2 || url.origin !== origin)
            return issue(path, 'Unexpected redirect', { status })
          if (next.origin === origin) {
            if (next.search || !aliases.includes(next.pathname)) return issue(path, 'Unexpected redirect', { status })
          } else if (signedSpaceAsset(file, next)) {
            report.cdnRedirects++
          } else return issue(path, 'Unexpected redirect', { status })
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
          if (count > file.bytes + 256 * 1024) return issue(path, 'Oversized response')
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
    // The Space's LFS copy is checked by hash. Inference uses verified pieces.
    const binaryWasm = space && file.type === 'application/wasm' && type === 'application/octet-stream'
    if (file.type !== type && !binaryWasm) issue(path, 'Expected ' + file.type)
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
  const files = space && release.spaceFiles !== undefined ? release.spaceFiles : release.files
  const runtime = files.find((file) => file.type === 'application/wasm')
  const prefix = runtime.path + '.part/'
  const parts = files.filter((file) => file.part)
  const downloaded = new Map()
  const sample = /^(?:assets\/|studio\/(?:offline\.|assets\/index\.|\w+\.bin$)|notices\.txt$|robots\.txt$)/
  for (const file of files) {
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
        const result = await fetchBytes(route, aliases, file)
        if (!result) return
        report.checked++
        const { headers, bytes } = result
        checkHeaders(route, file, headers)
        const hash = digest(bytes)
        if (hash !== file.sha256 || bytes.length !== file.bytes) {
          const details = { bytes: bytes.length, sha256: hash }
          // Static Spaces reserves robots.txt. The app's noindex meta tags
          // remain part of the byte-for-byte HTML check below.
          if (space && route === '/robots.txt' && file.type === 'text/plain' &&
              bytes.equals(Buffer.from('User-agent: *\nAllow: /\n')) &&
              file.sha256 === digest(Buffer.from('User-agent: *\nDisallow: /\n'))) {
            report.hostOverrides.push({ path: route, rule: 'Allow: /' })
            return
          }
          if (space && file.type === 'text/html') {
            if (reviewedSpaceHtml(bytes, file)) {
              report.reviewedHtml++
              return
            }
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
