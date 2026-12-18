// Operator-only local CLI. Keep this module out of the Netlify Function and web bundle.
import { getStore } from '@netlify/blobs'
import { createHash, randomBytes } from 'node:crypto'
import { fstatSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { testerName, testerStore } from './netlify-gate.mjs'

const origin = 'https://modiff.sourav-das.in'
const siteID = '12fd0919-3ab4-43f1-ba43-90cf15ebf011'
class OperatorError extends Error {}
const usage =
  'Use list, create --minutes N --pipe, rotate USER --minutes N --pipe or revoke USER. See TESTER-ACCESS.md.'

export function openTesterStore(token, open = getStore) {
  if (typeof token !== 'string' || !token.trim()) throw new OperatorError('Sign in to Netlify CLI first.')
  return open({
    name: testerStore,
    siteID,
    token,
    consistency: 'strong',
    fetch(url, options) {
      // The SDK exchanges the account credential for signed storage URLs.
      // Only the Netlify API for this project can receive that credential.
      const target = new URL(url)
      if (target.protocol !== 'https:' || target.username || target.password) throw Error()
      if (new Headers(options.headers).has('authorization')) {
        if (
          target.origin !== 'https://api.netlify.com' ||
          !target.pathname.startsWith('/api/v1/blobs/' + siteID + '/')
        )
          throw Error()
      }
      return fetch(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(30_000) })
    },
  })
}

function localStore() {
  // Netlify CLI's env-paths config location. Never accept tokens or target overrides as arguments.
  const home = homedir()
  const dir =
    process.platform === 'win32'
      ? join(process.env.APPDATA || join(home, 'AppData', 'Roaming'), 'netlify', 'Config')
      : process.platform === 'darwin'
        ? join(home, 'Library', 'Preferences', 'netlify')
        : join(process.env.XDG_CONFIG_HOME || join(home, '.config'), 'netlify')
  let token
  try {
    if (!isAbsolute(dir)) throw Error()
    const config = JSON.parse(readFileSync(join(dir, 'config.json'), 'utf8'))
    token = config.users[config.userId].auth.token
  } catch {
    throw new OperatorError('Cannot read a current Netlify CLI login. Run netlify login first.')
  }
  return openTesterStore(token)
}

export function pipeOutput(tty, mode) {
  // Windows reports FIFO mode bits even where Stats.isFIFO() returns false.
  const type = mode & 0o170000
  return !tty && (type === 0o010000 || type === 0o140000)
}

function status(username, data) {
  if (isDeepStrictEqual(data, { revoked: true })) return { username, status: 'revoked', expiresAt: null }
  const { expiresAt, sha256 } = data || {}
  if (
    !Number.isSafeInteger(expiresAt) ||
    typeof sha256 !== 'string' ||
    !/^[a-f0-9]{64}$/.test(sha256) ||
    !isDeepStrictEqual(data, { expiresAt, sha256 })
  )
    return { username, status: 'invalid', expiresAt: null }
  return { username, status: expiresAt > Date.now() ? 'active' : 'expired', expiresAt }
}

async function update(store, key, data, condition) {
  const result = await store.setJSON(key, data, condition)
  // Confirm the write independently before releasing a credential or claiming revocation.
  if (!result.modified || !isDeepStrictEqual(await store.get(key, { type: 'json' }), data))
    throw new OperatorError('Write unconfirmed. Check list for the current state before trying again.')
}

export async function administer(args, open, piped) {
  const [action, ...options] = args
  if (action === 'list' && !options.length) {
    const store = open()
    const { blobs } = await store.list()
    const result = []
    for (const { key } of blobs) {
      if (!testerName.test(key)) throw new OperatorError('Unexpected key in the tester store.')
      result.push(status(key, await store.get(key, { type: 'json' })))
    }
    return result
  }
  if (!['create', 'rotate', 'revoke'].includes(action)) throw new OperatorError(usage)
  const username = action === 'create' ? 'tester-' + randomBytes(12).toString('hex') : options.shift()
  if (!testerName.test(username)) throw new OperatorError(usage)
  const [flag, minutes, output] = options
  if (action === 'revoke') {
    if (options.length) throw new OperatorError(usage)
  } else {
    if (
      options.length !== 3 ||
      flag !== '--minutes' ||
      !/^[1-9]\d{0,5}$/.test(minutes) ||
      Number(minutes) > 129600 ||
      output !== '--pipe'
    )
      throw new OperatorError(usage)
    if (!piped) throw new OperatorError('Pipe new credentials to a private consumer. See TESTER-ACCESS.md.')
  }

  const store = open()
  let condition = { onlyIfNew: true }
  if (action !== 'create') {
    const current = await store.getWithMetadata(username, { type: 'json' })
    if (typeof current?.etag !== 'string' || !current.etag.trim() || current.etag.trim() === '*')
      throw new OperatorError('Tester unavailable or missing a revision. Check list.')
    condition = { onlyIfMatch: current.etag }
    const info = status(username, current.data)
    if (action === 'revoke') {
      if (info.status !== 'revoked') await update(store, username, { revoked: true }, condition)
      return { username, status: 'revoked', expiresAt: null }
    }
    if (info.status !== 'active') throw new OperatorError('Only active tester credentials can be rotated.')
  }

  const password = randomBytes(32).toString('base64url')
  const header = 'Basic ' + Buffer.from(username + ':' + password).toString('base64')
  const sha256 = createHash('sha256').update(header).digest('hex')
  const expiresAt = Date.now() + Number(minutes) * 60_000
  await update(store, username, { sha256, expiresAt }, condition)
  return { origin, username, password }
}

if (import.meta.main) {
  try {
    const piped = pipeOutput(process.stdout.isTTY, fstatSync(1).mode)
    const result = await administer(process.argv.slice(2), localStore, piped)
    writeFileSync(1, JSON.stringify(result) + '\n')
  } catch (error) {
    // Upstream errors can include the config path, account details or a signed URL.
    console.error(
      error instanceof OperatorError
        ? error.message
        : 'Tester command failed. Check the CLI login, project access and list before retrying.',
    )
    process.exitCode = 1
  }
}
