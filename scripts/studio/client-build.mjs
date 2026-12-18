// Build an isolated copy of the paired client, never the desktop working tree.
// The only additions to its entry point are authoring and the offline transport.
import { adaptBrowserControls } from './browser-controls.mjs'
import { adaptDesktopControls } from './desktop-controls.mjs'
import { invite } from '../edition.mjs'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, existsSync, writeFileSync, readdirSync, lstatSync } from 'node:fs'
import { dirname, resolve, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '../..')
const revision = JSON.parse(readFileSync(resolve(here, 'snapshot.json'))).gallerySource
const tree = '1742ad1e97d28a0165af52a34183b5e539b16268'
const sibling = resolve(root, '../MoDiff-client')
const cache = resolve(root, '.studio-build', 'client-' + revision)
mkdirSync(cache, { recursive: true })
if (lstatSync(cache).isSymbolicLink()) throw Error('Unexpected linked client cache')
const env = { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_NO_REPLACE_OBJECTS: '1' }
for (const key of Object.keys(env)) if (/^VITE_|^MODIFF_|^HF_/i.test(key)) delete env[key]
const git = (cwd, ...args) => execFileSync('git', args, { cwd, env, windowsHide: true, encoding: 'utf8' }).trim()
const valid = (repo) => {
  try {
    return existsSync(repo) && git(repo, 'rev-parse', '--verify', revision + '^{tree}') === tree
  } catch {
    return false
  }
}
function clientSource() {
  if (valid(sibling)) return sibling
  const bare = resolve(cache, 'source.git')
  if (!valid(bare)) {
    if (process.env.HF_HUB_OFFLINE === '1') throw Error('Offline build needs the paired client revision')
    git(cache, 'init', '--bare', bare)
    git(
      bare,
      '-c',
      'credential.helper=',
      'fetch',
      '--depth=1',
      '--no-tags',
      'https://github.com/sdevil7th/MoDiff-client.git',
      revision,
    )
    if (!valid(bare)) throw Error('Unexpected paired client tree')
  }
  return bare
}
function run(exe, args, cwd) {
  execFileSync(exe, args, { cwd, env, stdio: 'inherit', windowsHide: true })
}
export function prepareClient() {
  const project = resolve(cache, 'project')
  mkdirSync(project, { recursive: true })
  if (lstatSync(project).isSymbolicLink()) throw Error('Unexpected linked project directory')
  const archive = resolve(cache, 'client.tar')
  git(clientSource(), 'archive', '--format=tar', '--output=' + archive, revision)
  run('tar', ['-xf', archive, '-C', project], cache)
  for (const local of readdirSync(project)) {
    if (local.startsWith('.env') || local.startsWith('vite.config.local.'))
      throw Error('Local settings in isolated Studio build')
  }
  const marker = resolve(cache, 'dependencies')
  const lock = createHash('sha256')
    .update(readFileSync(resolve(project, 'package-lock.json')))
    .digest('hex')
  if (
    !existsSync(marker) ||
    readFileSync(marker, 'utf8') !== lock ||
    !existsSync(resolve(project, 'node_modules/vite/bin/vite.js'))
  ) {
    const args = ['ci', '--ignore-scripts', '--no-fund', '--no-audit', '--prefer-offline']
    if (process.env.HF_HUB_OFFLINE === '1') args.push('--offline')
    if (process.env.npm_execpath) run(process.execPath, [process.env.npm_execpath, ...args], project)
    else if (process.platform === 'win32')
      run(
        process.execPath,
        [resolve(dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js'), ...args],
        project,
      )
    else run('npm', args, project)
    writeFileSync(marker, lock)
  }
  return project
}
export function buildClient() {
  const bridgePath = resolve(here, 'websiteAuthoring.ts')
  const bridge = readFileSync(bridgePath)
  const selection = readFileSync(resolve(here, 'WebsiteSelection.tsx'))
  const peer = resolve(sibling, 'src/studio/websiteAuthoring.ts')
  if (
    existsSync(peer) &&
    readFileSync(peer, 'utf8').replaceAll('\r\n', '\n') !== bridge.toString().replaceAll('\r\n', '\n')
  )
    throw Error('The paired authoring interface differs. Review both files and sync the approved client snapshot.')
  const hash = createHash('sha256')
    // The same pinned checkout is reused when switching editions. Never
    // package the other edition's cached editor alongside the current host.
    .update(invite ? 'invite' : 'owner')
    .update(readFileSync(resolve(here, 'browser-controls.mjs')))
    .update(readFileSync(resolve(here, 'BrowserControls.tsx')))
    .update(readFileSync(resolve(here, 'browser-controls.css')))
    .update(readFileSync(resolve(here, 'websiteRun.ts')))
    .update(readFileSync(resolve(here, '../../src/browserRunContract.ts')))
    .update(readFileSync(resolve(here, 'desktop-controls.mjs')))
    .update(readFileSync(resolve(here, 'WebsiteTools.tsx')))
    .update(bridge)
    .update(selection)
    .update(readFileSync(fileURLToPath(import.meta.url)))
    .digest('hex')
  const marker = resolve(cache, 'build.sha256')
  const dir = resolve(cache, 'project/dist')
  if (!existsSync(marker) || readFileSync(marker, 'utf8') !== hash || !existsSync(resolve(dir, 'index.html'))) {
    // An interrupted rebuild can leave the other edition's files in place.
    // Invalidate the previous marker before touching the shared directory.
    writeFileSync(marker, '')
    const project = prepareClient()
    writeFileSync(
      resolve(project, 'src/studio/websiteAuthoring.ts'),
      bridge.toString() + '\nexport { choices as websiteChoices };\n',
    )
    writeFileSync(resolve(project, 'src/components/WebsiteSelection.tsx'), selection)
    for (const [path, before, after] of [
      [
        'src/components/SelectionToolbar.tsx',
        'const TOOLBAR_MARGIN = 8;',
        "import { WebsiteSelection } from './WebsiteSelection';\nconst TOOLBAR_MARGIN = 8;",
      ],
      [
        'src/components/SelectionToolbar.tsx',
        '{replacementSource && replacementTarget ? (',
        '{singleActionNode && <WebsiteSelection />}\n      {replacementSource && replacementTarget ? (',
      ],
      [
        'src/main.tsx',
        'createRoot(document.getElementById',
        "import { installWebsiteAuthoringBridge } from './studio/websiteAuthoring';\ninstallWebsiteAuthoringBridge();\ncreateRoot(document.getElementById",
      ],
      ['src/utils/requestJson.ts', 'await fetch(url,', 'await window.modiffLocalTransport.fetch(url,'],
      ['src/stores/useWebsocketStore.ts', 'new WebSocket(', 'new window.modiffLocalTransport.OfflineSocket('],
    ]) {
      const target = resolve(project, path)
      const text = readFileSync(target, 'utf8')
      if (text.split(before).length !== 2) throw Error('Review changed authoring integration in ' + path)
      writeFileSync(target, text.replace(before, after))
    }
    adaptBrowserControls(project, invite)
    adaptDesktopControls(project)
    run(
      process.execPath,
      [resolve(project, 'node_modules/typescript/bin/tsc'), '-p', 'tsconfig.app.json', '--noEmit'],
      project,
    )
    run(
      process.execPath,
      [resolve(project, 'node_modules/vite/bin/vite.js'), 'build', '--logLevel', 'warn'],
      project,
    )
    if (
      !readFileSync(resolve(dir, 'assets/index.js'), 'utf8').includes('modiffAuthoring') &&
      !readdirSync(resolve(dir, 'assets')).some(
        (name) =>
          name.endsWith('.js') && readFileSync(resolve(dir, 'assets', name), 'utf8').includes('modiffAuthoring'),
      )
    )
      throw Error('Missing authoring bridge')
    writeFileSync(marker, hash)
  }
  const files = new Map()
  for (const file of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (file.isDirectory()) continue
    const path = resolve(file.parentPath, file.name)
    const name = relative(dir, path).replaceAll('\\', '/')
    if (!file.isFile() || !/^(?:assets\/)?[\w.-]+$/.test(name)) throw Error('Unexpected client file ' + name)
    files.set('web/' + name, readFileSync(path))
  }
  return files
}
