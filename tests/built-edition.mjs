import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const html = readFileSync(join(process.env.MODIFF_UI_DIST || 'dist', 'index.html'), 'utf8')
export const isInvite = html.includes('<meta name="modiff-edition" content="invite"')
