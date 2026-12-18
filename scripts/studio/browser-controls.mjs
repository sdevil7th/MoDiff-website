import { readFileSync, writeFileSync, copyFileSync } from 'node:fs'
import { resolve } from 'node:path'
export function adaptBrowserControls(project, invite) {
  if (typeof invite !== 'boolean') throw Error('Choose the Studio edition before building')
  // The pinned editor has its own Vite config and a deliberately clean env.
  // Keep the type broad so both variants type-check against the shared API.
  writeFileSync(resolve(project, 'src/studio/edition.ts'), `export const INVITE: boolean = ${JSON.stringify(invite)};\n`)
  for (const [from, to] of [
    ['BrowserControls.tsx', 'components/BrowserControls.tsx'],
    ['browser-controls.css', 'components/browser-controls.css'],
    ['websiteRun.ts', 'studio/websiteRun.ts'],
    ['../../src/browserRunContract.ts', 'studio/browserRunContract.ts'],
  ])
    copyFileSync(new URL(from, import.meta.url), resolve(project, 'src', to))
  function patch(file, names, edits) {
    const target = resolve(project, 'src', file.includes('/') ? file + '.ts' : 'components/' + file + '.tsx')
    let text = readFileSync(target, 'utf8').replaceAll('\r\n', '\n')
    for (const [before, after] of edits) {
      if (text.split(before).length !== 2) throw Error('Review browser controls in ' + file + ' at ' + before)
      text = text.replace(before, () => after)
    }
    if (names) text = 'import { ' + names + " } from './BrowserControls';\n" + text
    writeFileSync(target, text)
  }
  const launcher = resolve(project, 'src/components/DeveloperWorkflowLauncher.tsx')
  writeFileSync(
    launcher,
    "import { browserTasks, isBrowserTask } from '../studio/browserRunContract';\n" +
      readFileSync(launcher, 'utf8'),
  )
  // The text category excludes the native media source by default. Reuse the
  // typed factory to satisfy the required image port. Text stays on its stage.
  patch('workflow/workflowDraft', '', [
    [
      "if (['Image', 'Audio', 'Video'].includes(workflowTaskCategory(starter.task))) {",
      "if (starter.task === 'image_to_text' || ['Image', 'Audio', 'Video'].includes(workflowTaskCategory(starter.task))) {",
    ],
    ['if (!outputCount)', "if (!outputCount && starter.task !== 'image_to_text')"],
  ])
  patch('OperationModelPicker', 'WebModels, useWebChoice', [
    [
      'const hint = operationAuthoring(node)!;',
      'const hint = operationAuthoring(node)!;\n  const web = useWebChoice();',
    ],
    [
      "const selectedName = current ? choiceLabel(current) : effective || 'Choose model';",
      "const selectedName = web.model?.name ?? (current ? choiceLabel(current) : effective || 'Choose model');",
    ],
    ["{resourceMode !== 'expert' && choices.some", "{!web.embedded && resourceMode !== 'expert' && choices.some"],
    [
      '<div className="flex gap-2">\n              <ModiffButton tone={installed ?',
      '{window.modiffLocalTransport ? <WebModels task={hint.operation.task ?? undefined} query={query} close={close} entries={groupWorkflowModels(visible, current?.id).map(({id, primary:choice})=>({id,title:choiceLabel(choice),repo:choice.repo ?? ""}))}/> : <><div className="flex gap-2">\n              <ModiffButton tone={installed ?',
    ],
    ['          </div>\n        </ModiffDialog>', '          </>}\n          </div>\n        </ModiffDialog>'],
  ])
  patch('TopBar', 'WebButtons, useWebChoice', [
    ['function TopBar() {', 'function TopBar() {\n  const web=useWebChoice();'],
    ['{!compact && policies}', '{!compact && policies}\n          {web.embedded ? <WebButtons/> : <>'],
    [
      '<ProgressBadge progress={currentTask?.progress ?? 0} taskCount={taskCount} />',
      '<ProgressBadge progress={currentTask?.progress ?? 0} taskCount={taskCount} /></>}',
    ],
  ])
  patch('CustomNode', 'BrowserBody, useWebChoice', [
    [
      'const validationSeverity = isClusterGraphProjection ?',
      'const browser=useWebChoice(); const webModel = !!browser.model && node.id===browser.run?.modelNodeId; const validationSeverity = isClusterGraphProjection || webModel ?',
    ],
    [
      'const validationMessage = isClusterGraphProjection',
      'const validationMessage = isClusterGraphProjection || webModel',
    ],
    [
      '<div data-node-fields className="grid min-w-0 grid-cols-1 gap-2">',
      '<div data-node-fields className="grid min-w-0 grid-cols-1 gap-2"><BrowserBody id={node.id}>',
    ],
    [
      '              </ErrorBoundary>\n            </div>',
      '              </ErrorBoundary></BrowserBody>\n            </div>',
    ],
  ])
  patch('StudioPanel', 'WebReadiness, useWebChoice', [
    [
      'export default function StudioPanel() {',
      'export default function StudioPanel() {\n  const web=useWebChoice();',
    ],
    [
      '{customGraphMode\n                        ? runReadiness.blockingIssues.some',
      '{web.model?.name ?? (customGraphMode\n                        ? runReadiness.blockingIssues.some',
    ],
    [': selectedModelName}', ': selectedModelName)}'],
    ['{customGraphMode ? <GraphArtifactActions', '{!web.run && customGraphMode ? <GraphArtifactActions'],
    ['{templateGraphPreparing ? (', '{web.run ? <WebReadiness/> : templateGraphPreparing ? ('],
    ['blockers={runReadiness.blockingIssues}', 'blockers={web.model ? [] : runReadiness.blockingIssues}'],
    ['{inspectExactNode && graphNodes.length', '{!web.model && inspectExactNode && graphNodes.length'],
  ])
}
