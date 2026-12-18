// Local package rehearsal only. Keep this helper outside both published trees.
// Serve just the audited bytes and use Netlify's actual path-specific policies.
// The Static Space relies on the HTML's own CSP and portable part manifest.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { lstatSync, readFileSync, realpathSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'

const release = JSON.parse(readFileSync(new URL('./release.json', import.meta.url), 'utf8'))

function netlifyRules(root) {
  const source = readFileSync(join(root, '_headers'), 'utf8')
  const rules = source.trim().split(/\n\n/).map((block) => {
    const [scope, ...entries] = block.split('\n')
    const wildcard = scope.endsWith('*')
    const headers = entries.map((line) => {
      const i = line.indexOf(': ')
      assert(i > 2)
      return [line.slice(2, i), line.slice(i + 2)]
    })
    return { scope, wildcard, headers }
  })
  return (path) => {
    const values = {}
    for (const { scope, wildcard, headers } of rules) {
      if (wildcard ? !path.startsWith(scope.slice(0, -1)) : scope !== path) continue
      for (const [key, value] of headers) {
        assert(!Object.hasOwn(values, key), 'Overlapping Netlify headers')
        values[key] = value
      }
    }
    return values
  }
}

function loadFiles(root, entries) {
  assert(lstatSync(root).isDirectory())
  const files = new Map()
  for (const item of entries) {
    assert(/^[\w.-]+(?:\/[\w.-]+)*$/.test(item.path) && !item.path.includes('..'))
    const filename = join(root, item.path)
    const stat = lstatSync(filename)
    assert(stat.isFile() && stat.nlink === 1 && stat.size === item.bytes && realpathSync(filename) === filename)
    const bytes = readFileSync(filename)
    assert.equal(createHash('sha256').update(bytes).digest('hex'), item.sha256)
    const file = { bytes, type: item.type }
    const path = '/' + item.path
    files.set(path, file)
    if (path === '/404.html') files.set('/404', file)
    if (path.endsWith('/index.html')) {
      const route = path.slice(0, -'index.html'.length)
      files.set(route, file)
      if (route !== '/') files.set(route.slice(0, -1), file)
    }
  }
  return files
}

export function publicServer(netlify = false) {
  const root = join(import.meta.dirname, netlify ? 'netlify' : 'space')
  const files = loadFiles(root, netlify ? release.files : release.spaceFiles)
  const rules = netlify ? netlifyRules(root) : () => ({})
  return createServer((request, response) => {
    const path = request.url.split('?', 1)[0]
    const headers = rules(path)
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.writeHead(405, { ...headers, Allow: 'GET, HEAD' })
      return response.end()
    }
    const file = files.get(path) ?? files.get('/404.html')
    response.writeHead(files.has(path) ? 200 : 404, {
      'Content-Type': file.type,
      'Content-Length': file.bytes.length,
      ...headers,
    })
    response.end(request.method === 'HEAD' ? undefined : file.bytes)
  })
}

if (import.meta.main) {
  const [mode, input, ...rest] = process.argv.slice(2)
  assert(!rest.length && ['--local', '--netlify'].includes(mode) && /^\d{1,5}$/.test(input))
  const server = publicServer(mode === '--netlify')
  server.listen(Number(input), '127.0.0.1', () => {
    console.log('MoDiff Web', release.build, 'http://127.0.0.1:' + server.address().port)
  })
}
