// Loopback-only rehearsal of an authenticated host. Never contacts an identity
// provider. Exercise the exact deployable module with a disposable HttpOnly cookie.
import { once } from 'node:events'
import { createServer } from 'node:http'
import { pathToFileURL } from 'node:url'
import { Readable } from 'node:stream'

export async function fixture(entry) {
  const { default: worker } = await import(pathToFileURL(entry))
  const server = createServer(async (req, res) => {
    if (req.headers.host !== new URL(origin).host) return res.writeHead(400).end()
    if (req.url === '/test-session' && req.method === 'POST' && req.headers.origin === origin) {
      req.resume()
      return res
        .writeHead(303, { Location: '/', 'Set-Cookie': 'qa=active; HttpOnly; SameSite=Strict; Path=/' })
        .end()
    }
    if (req.url === '/signout-with-chatgpt?return_to=%2F') {
      return res.writeHead(303, { Location: '/', 'Set-Cookie': 'qa=; HttpOnly; Path=/; Max-Age=0' }).end()
    }
    if (req.headers.cookie !== 'qa=active') {
      return res
        .writeHead(401, { 'Content-Type': 'text/html', 'Cache-Control': 'no-store' })
        .end('<form method="post" action="/test-session"><button>Continue with ChatGPT</button></form>')
    }
    const reply = worker.fetch(new Request(origin + req.url, { method: req.method }))
    res.writeHead(reply.status, Object.fromEntries(reply.headers))
    if (reply.body) Readable.fromWeb(reply.body).pipe(res)
    else res.end()
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  return { origin, close: () => server.close() }
}
