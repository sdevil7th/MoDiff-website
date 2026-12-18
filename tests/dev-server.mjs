// Opt in to testing the actual Vite dev process. Never reuse preview or
// private profiles, or attribute a source run to the last dist manifest.
import assert from 'node:assert/strict'

const arg = process.argv.find((value) => value.startsWith('--dev='))
const edition = arg?.slice(6)
export const dev = arg && {
  edition,
  origin: 'http://127.0.0.1:' + (edition === 'invite' ? 5174 : 5173),
  dir: 'output/dev/' + edition,
}
if (dev) {
  assert(['owner', 'invite'].includes(edition) && !process.argv.includes('--private'))
  for (const path of ['/app/', '/studio/']) {
    const response = await fetch(dev.origin + path, { redirect: 'error', signal: AbortSignal.timeout(15000) })
    assert.equal(response.status, 200)
    const html = await response.text()
    assert(html.includes('<meta name="modiff-edition" content="' + edition + '"'), 'Wrong edition at ' + path)
    if (path === '/app/') assert(html.includes('/@vite/client') && html.includes('/src/main.tsx'))
    else {
      assert(html.includes('/studio/offline.js') && !html.includes('/@vite/client'), 'Dev returned the host page instead of Studio')
      assert.match(response.headers.get('content-security-policy') || '', /connect-src 'self';/)
    }
  }
  const notices = await fetch(dev.origin + '/notices.txt', { redirect: 'error', signal: AbortSignal.timeout(15000) })
  assert.match(notices.headers.get('content-type') || '', /^text\/plain/)
  const text = await notices.text()
  assert(text.includes('Created using Bonsai Image by Prism ML'))
  assert.equal(text.includes('Qwen Research License'), edition === 'owner')
  console.log('Testing Vite development server', dev.origin, edition)
}

export function checkSocket(page, errors) {
  page.on('websocket', (socket) => {
    const url = new URL(socket.url())
    if (dev && url.origin === dev.origin.replace('http:', 'ws:') && url.pathname === '/' && url.searchParams.has('token'))
      return
    errors.push('Unexpected WebSocket')
  })
}
