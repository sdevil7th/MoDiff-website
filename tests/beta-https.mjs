// Optional release check. Pass an unpacked site and its private manifest.
// OpenSSL creates a disposable key in memory. Only this client trusts its certificate.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { get } from 'node:https'
import { preview } from 'vite'
import { pageHeaders, studioHeaders } from '../scripts/headers.ts'
import { audit } from '../scripts/release.mjs'

const [, , root, receipt] = process.argv
assert(root && receipt, 'Supply a static directory and JSON manifest')
const manifest = JSON.parse(readFileSync(receipt, 'utf8'))
assert.deepEqual(audit(root), manifest)
// macOS LibreSSL treats '-' as a literal filename. Use its standard device paths.
const mac = process.platform === 'darwin'
const result = spawnSync(
  'openssl',
  [
    'req',
    '-config',
    mac ? '/dev/stdin' : '-',
    '-x509',
    '-nodes',
    '-newkey',
    'rsa:2048',
    '-days',
    '1',
    '-subj',
    '/CN=127.0.0.1',
    '-keyout',
    mac ? '/dev/stdout' : '-',
  ],
  {
    encoding: 'utf8',
    input: '[req]\ndistinguished_name=dn\nx509_extensions=local\n[dn]\n[local]\nsubjectAltName=IP:127.0.0.1\n',
    windowsHide: true,
  },
)
assert.equal(result.status, 0, 'Could not generate a temporary certificate with OpenSSL')
const pem = result.stdout
const key = pem.match(/-----BEGIN (?:RSA )?PRIVATE KEY-----[^-]+-----END (?:RSA )?PRIVATE KEY-----/)?.[0]
const cert = pem.match(/-----BEGIN CERTIFICATE-----[^-]+-----END CERTIFICATE-----/)?.[0]
assert(key && cert, 'Expected a certificate and key')
const host = '127.0.0.1'
const port = 4897
const app = await preview({
  build: { outDir: root },
  preview: { host, port, strictPort: true, https: { cert, key } },
})
try {
  for (const file of manifest.files) {
    const path = '/' + file.path.replace(/(^|\/)index\.html$/, '$1')
    const response = await new Promise((resolve, reject) => {
      get({ host, port, ca: cert, path }, resolve).on('error', reject)
    })
    assert(response.socket.authorized)
    assert.equal(response.statusCode, 200, path)
    const policy = path.startsWith('/studio/') ? studioHeaders : pageHeaders
    for (const [name, value] of Object.entries(policy)) {
      assert.equal(response.headers[name.toLowerCase()], value, path + ' ' + name)
    }
    const hash = createHash('sha256')
    for await (const bytes of response) hash.update(bytes)
    assert.equal(hash.digest('hex'), file.sha256, path)
  }
  console.log('Local TLS verified', manifest.files.length, 'response hashes and headers for', manifest.build)
} finally {
  await app.close()
}
