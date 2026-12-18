import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'

export function browserOptions() {
  return { channel: process.env.PLAYWRIGHT_CHANNEL || 'chrome', chromiumSandbox: true }
}
export function buildId(root = 'dist') {
  const hash = createHash('sha256')
  const all = readdirSync(root, { recursive: true, withFileTypes: true })
  const paths = all
    .filter((x) => x.isFile())
    .map((x) => relative(root, join(x.parentPath, x.name)).replaceAll('\\', '/'))
    .sort()
  for (const p of paths)
    hash.update(p + '\0').update(
      createHash('sha256')
        .update(readFileSync(join(root, p)))
        .digest(),
    )
  return hash.digest('hex')
}
