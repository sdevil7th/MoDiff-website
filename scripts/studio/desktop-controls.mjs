// Website-only edits to the verified, isolated client archive. Every source
// anchor must occur exactly once so an upstream change fails the build.
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

export function adaptDesktopControls(project) {
  const src = resolve(project, 'src')
  writeFileSync(resolve(src, 'components/WebsiteTools.tsx'), readFileSync(new URL('./WebsiteTools.tsx', import.meta.url)))

  function patch(file, imports, changes) {
    const path = resolve(src, file.includes('/') || file === 'App' ? file : 'components/' + file)
    const target = path + (/^(stores|studio)\//.test(file) ? '.ts' : '.tsx')
    let text = readFileSync(target, 'utf8').replaceAll('\r\n', '\n')
    for (const [from, to] of changes) {
      if (text.split(from).length !== 2) throw Error('Review Studio control in ' + file + ': ' + from.slice(0, 70))
      text = text.replace(from, () => to)
    }
    const folder = file === 'App' ? './components/' : file.includes('/') ? '../components/' : './'
    if (imports) text = `import { ${imports} } from '${folder}WebsiteTools';\n` + text
    writeFileSync(target, text)
  }

  // These actions also originate in keyboard commands, issue dialogs and
  // inspector fields. Adapt the common entry points, not particular buttons.
  patch('stores/useSettingsStore', '', [
    ['=> set({ modelManagerOpener: opener })', "=> opener ? window.parent.postMessage({type:'modiff:models'}, window.location.origin) : set({ modelManagerOpener: null })"],
    ['=> set({ galleryLibraryOpen: open })', "=> open ? window.parent.postMessage({type:'modiff:library'}, window.location.origin) : set({ galleryLibraryOpen: false })"],
  ])
  patch('DeveloperWorkflowLauncher', 'website', [
    // Headless UI dismisses a dialog when its iframe becomes zero-sized.
    // A trip to Models temporarily hides Studio, but must keep the task list.
    ['onClose={dismiss}', 'onClose={() => { if (!window.frameElement?.closest("[hidden]")) dismiss(); }}'],
    ['Choose a task to create its connected nodes. Models load when you run.',
      'Choose a task to create its connected nodes. Browser runs need a compatible model.'],
    ['(!downloaded || c.downloaded)', '(!downloaded || isBrowserTask(c.task))'],
    ['!searching && matches.some', '!downloaded && !searching && matches.some'],
    ['<ModiffCheckbox checked={downloaded} onCheckedChange={setDownloaded} label="With downloaded models" />',
      `<div className="flex flex-wrap items-center gap-3">
        <ModiffCheckbox checked={downloaded} onCheckedChange={(checked) => {
          setDownloaded(checked);
          if (checked) chooseCategory('All');
        }} label="Runs in browser" />
        <ModiffButton size="compact" onClick={() => website('models')}>Browser models</ModiffButton>
      </div>`],
    ['{card.description && (', `<span className="block text-xs font-normal text-modiff-subtle-text">
        {isBrowserTask(card.task) ? 'Browser · ' + browserTasks[card.task] : 'Edit here · Run on desktop'}
      </span>
      {card.description && (`],
    ['>Custom nodes</span>', '>Custom nodes require MoDiff desktop</span>'],
    ...['hub', 'local'].map((kind) => [
      `disabled={Boolean(busy)} onClick={() => setCustomSource('${kind}')}`,
      `disabled title="Custom Python requires MoDiff desktop" onClick={() => setCustomSource('${kind}')}`,
    ]),
    ['No workflow capabilities are available. Check the backend connection.', 'The browser catalog is unavailable. Reload Studio or retry.'],
  ])
  patch('App', 'desktop, WebsitePanel, BrowserAssets', [
    ['&& <AssetsLibraryPanel />', '&& (desktop ? <AssetsLibraryPanel /> : <BrowserAssets />)'],
    ['&& <ModelsLibraryPanel />', '&& (desktop ? <ModelsLibraryPanel /> : <WebsitePanel name="models" />)'],
  ])
  patch('StudioPanel', 'desktop', [
    ['{showFullStudioForm && missingInstallTarget ? (', '{desktop && showFullStudioForm && missingInstallTarget ? ('],
    ['&& customGraphMode ? <GraphArtifactActions', '&& desktop && customGraphMode ? <GraphArtifactActions'],
    ['Choose a task in the canvas, browse templates, or add a node from the Nodes panel to build manually.',
      'Choose a task to start with connected nodes, or add nodes manually from the node library.'],
    ['</div>\n            <StudioButton\n              fullWidth\n              tone="secondary"\n              icon={<GalleryVerticalEnd size={15} />}',
      '</div>\n            <StudioButton fullWidth tone="primary" onClick={() => useStudioStore.getState().setLauncherDismissed(false)}>Choose a task</StudioButton>\n            <StudioButton\n              fullWidth\n              tone="secondary"\n              icon={<GalleryVerticalEnd size={15} />}'],
  ])
  patch('UserGuideDialog', '', [
    ["'Guía de MoDiff' : 'MoDiff guide'", "'Guía de MoDiff para escritorio' : 'MoDiff desktop guide'"],
  ])
  patch('NodeList', 'desktop', [
    ['Saved Blocks reuse canvas nodes. Custom nodes run your Python code.',
      'Keep Blocks inside your workflow. The shared Block library and custom Python nodes require desktop MoDiff.'],
    ['<HuggingFaceNodeGroups\n', '{desktop && <HuggingFaceNodeGroups\n'],
    ['sections={huggingFaceSections}\n      />', 'sections={huggingFaceSections}\n      />}'],
    ['{userBlocksOpen ? (\n          <TreeChildrenPanel', `{userBlocksOpen && !desktop &&
        <p className="p-2 text-sm text-modiff-subtle-text">Save a workflow to keep its Blocks. Importing or sharing reusable Blocks requires desktop MoDiff.</p>}
        {userBlocksOpen && desktop ? (\n          <TreeChildrenPanel`],
  ])
  patch('NodeSearchDialog', 'desktop', [
    ['{!libraryLoaded || !snapshotLoaded || (handleType && !interfacesLoaded) ? (',
      '{desktop && (!libraryLoaded || !snapshotLoaded || (handleType && !interfacesLoaded)) ? ('],
    ['{libraryError || snapshotError || (handleType && interfacesError) ? (',
      '{desktop && (libraryError || snapshotError || (handleType && interfacesError)) ? ('],
  ])
  patch('GraphList', '', [
    ["{libraryTab === 'start' ? (", `{String(libraryTab) === 'examples' ? (
        <section className="grid gap-3 p-3 text-sm text-modiff-subtle-text">
          <p>Browse desktop recipe previews or choose Start to create a workflow from a task.</p>
          <ModiffButton onClick={() => useSettingsStore.getState().setTemplateBrowserOpen(true)}>Browse template previews</ModiffButton>
        </section>
      ) : libraryTab === 'start' ? (`],
  ])
  patch('OperationCatalogPanel', '', [
    ['Execution adapter available.', 'Desktop execution adapter available.'],
    ['Runtime setup required in Setup.', 'Desktop setup required.'],
    ['Runtime available; Run still checks models and resources.', 'Check the runtime and models in MoDiff desktop.'],
  ])
  patch('fields/LayoutConditioningField', 'desktop', [
    ['disabled={props.disabled || !referenceContext || loadingReferences}', 'disabled={!desktop || props.disabled || !referenceContext || loadingReferences}'],
    ["'Read encoded references'", "'Read encoded references · Desktop'"],
  ])
  // Preserve editing a Block in its current workflow. Creating or updating
  // a reusable definition requires a desktop library and its validation.
  patch('Workflow', 'desktop', [
    ['if (!userBlocksLoaded || blueprints.length === 0) return;', 'if (!desktop || !userBlocksLoaded || blueprints.length === 0) return;'],
    ['Use Save as Block to add it to the library.', 'Use desktop MoDiff to add it to the library.'],
  ])
  patch('BlockSaveDialogContentV2', 'desktop', [
    ['{capabilities?.saveAsNewUserNode ? (', '{desktop && capabilities?.saveAsNewUserNode ? ('],
    ['{!nested && capabilities?.updateReusableDefinition ? (', '{desktop && !nested && capabilities?.updateReusableDefinition ? ('],
    ['<ModiffFieldShell label="Block name"', `<p>Save this workflow to keep your changes. Shared Block definitions require MoDiff desktop.</p>
        {desktop && <ModiffFieldShell label="Block name"`],
    ['</ModiffFieldShell>', '</ModiffFieldShell>}'],
  ])
  patch('LegacyUserBlockNode', 'desktop', [
    ['<ModiffButton disabled={savingChoice} onClick={() => void handleDefinitionChoice(\'new\')}>',
      '{desktop && <><ModiffButton disabled={savingChoice} onClick={() => void handleDefinitionChoice(\'new\')}>'],
    ['Update existing Block\n            </ModiffButton>', 'Update existing Block\n            </ModiffButton></>}'],
    ['Updating changes the reusable library definition but does not silently rewrite other workflow instances.',
      'Reusable definitions require MoDiff desktop.'],
  ])
  patch('BlockDetailDialogV2', '', [
    ['disabled={props.busy} onClick={() => props.onSwitch(true)}', 'disabled onClick={() => props.onSwitch(true)}'],
    ['Save active route and switch', 'Save active route and switch · Desktop'],
  ])
  patch('HuggingFaceClusterNode', 'desktop', [
    ['label="Customize as Block"', 'label="Customize as Block · Desktop"'],
    ['disabled={!definition || !selectedAdmissionId || forking}', 'disabled={!desktop || !definition || !selectedAdmissionId || forking}'],
  ])
  patch('StageNodeControls', '', [
    ['label={group.label}', "label={setup ? group.label + ' · Desktop' : group.label}"],
  ])
  patch('WorkspacePanel', 'desktop, WebsitePanel', [
    ...Object.entries({ RunQueuePanel: 'queue', ModelSetupPanel: 'setup', AppModePanel: 'app', CompatibilityPanel: 'compatibility' })
      .map(([panel, name]) => [`&& <${panel} />`, `&& (desktop ? <${panel} /> : <WebsitePanel name="${name}" />)`]),
    ["label: 'Run as app'", "label: 'Run as app · Desktop'"],
  ])
  patch('SettingsDialog', 'desktop, WebsitePanel', [
    ["{tab === 'tasks' && (", "{tab === 'tasks' && !desktop && <WebsitePanel name=\"queue\" />}\n        {tab === 'tasks' && desktop && ("],
    ['Models manages local artifacts and Hugging Face downloads. Setup contains runtime diagnostics and recovery\n              actions.',
      'Models manages downloads for this browser. To run a full desktop workflow, export your draft and open it in MoDiff desktop.'],
  ])
  patch('CustomExtensionsDialog', 'desktop, WebsitePanel', [
    ['<CustomExtensionsPanel {...props} onClose={onClose} closeGuard={guard} reportBusy={setBusy} />',
      '{desktop ? <CustomExtensionsPanel {...props} onClose={onClose} closeGuard={guard} reportBusy={setBusy} /> : <WebsitePanel name="custom" />}'],
  ])
  patch('TopBar', 'desktop, website', [
    ['onClick={handleWorkflowPackageExportClick}', "onClick={desktop ? handleWorkflowPackageExportClick : () => website('export')}"],
    ['Workflow and result packages', 'Browser workflow'],
    ['            Workflow package\n', '            Export draft\n'],
    ['Latest output package', 'Latest output package · Desktop'],
    ['Find saved media in Gallery.', 'Find saved media in Library.'],
    ['No result yet. Connect an Export stage to write media, or open Gallery for existing files.', 'Download saved browser results from Library.'],
    ['            Open Gallery\n', '            Open Library\n'],
    ['            API graph JSON\n', '            API graph JSON · Desktop\n'],
    ['            Service package\n', '            Service package · Desktop\n'],
    ['Automatic chooses supported placement and offload settings. Custom keeps your node settings.',
      'For desktop export only. Browser runs use their own device settings.'],
    ['aria-label={`Memory policy:', 'aria-label={`Desktop memory policy:'],
    ["{formResourceMode === 'auto' ? 'Auto' : 'Custom'}", "{formResourceMode === 'auto' ? 'Auto · Desktop' : 'Custom · Desktop'}"],
    ['title="Assess this workflow’s resources"', 'title="Browser and desktop resources"'],
    ['<RuntimeResourceMonitor active={Boolean(currentTask)} connected={isConnected} />',
      '{desktop && <RuntimeResourceMonitor active={Boolean(currentTask)} connected={isConnected} />}'],
    ['title="Gallery"', 'title="Library"'],
    ['<TopBarButton\n        icon={isConnected ?', '{desktop && <TopBarButton\n        icon={isConnected ?'],
    ["tone={isConnected ? 'success' : 'error'}\n      />", "tone={isConnected ? 'success' : 'error'}\n      />}"],
  ])

  patch('StudioCommandPalette', 'desktop, website', [
    ['Queue the current Studio graph.', 'Run a compatible workflow in this browser.'],
    ['disabled: isWorking || runBlocked,\n        run: onRun,', "disabled: desktop && (isWorking || runBlocked),\n        run: desktop ? onRun : () => website('run'),"],
    ['Ask the backend to stop the active or queued execution.', 'Stop the active browser run.'],
    ['disabled: !isWorking,\n        run: onInterrupt,', "disabled: desktop && !isWorking,\n        run: desktop ? onInterrupt : () => website('stop'),"],
    ['...(expertMode\n', '...(!desktop || expertMode\n'],
    ['Export API graph', 'Export draft'],
    ['Download the current runnable graph JSON.', 'Download the workflow to open on desktop.'],
    ['run: onExport,', "run: desktop ? onExport : () => website('export'),"],
    ['Open gallery', 'Open Library'],
    ['Inspect, compare, restore, rerun, and export outputs.', 'View saved images in this browser.'],
    ['Repair missing models and runtime readiness.', 'Learn how to run with browser models.'],
    ['if (!normalized) return commands;\n    return commands.filter(', `const availableCommands = commands.filter((item) => !['compare','restore-latest','rerun-latest'].includes(item.id));
    if (!normalized) return availableCommands;
    return availableCommands.filter(`],
    ['!open &&\n        modifier', 'desktop && !open &&\n        modifier'],
  ])

  patch('fields/AttentionField', 'desktop', [
    ['disabled={busy || !device}', 'disabled={!desktop || busy || !device}'],
    ['disabled={!tabId}', 'disabled={!desktop || !tabId}'],
    ["'Check this device'", "'Check device · Desktop'"],
    ["'Verify on next run'", "'Verify on desktop'"],
  ])

  // Preserve the desktop execution blocker for every graph. It is never a
  // repairable wiring error, so don't offer a reconnect as a graph fix.
  patch('studio/runReadiness', '', [
    ['MoDiff backend is not connected.', 'Full graph runs require MoDiff desktop.'],
    ['Start or reconnect the backend before running this graph.',
      'Export this draft to run on desktop. Choose a compatible model on a supported starter for browser runs.'],
    ['For an estimate now, open Resources → Check Auto execution plan.', 'Desktop MoDiff provides memory estimates for this draft.'],
  ])
  patch('studio/graphFixer', '', [
    ['(context.readinessIssues ?? []).forEach((readiness) => {',
      "(context.readinessIssues ?? []).forEach((readiness) => {\n    if (readiness.code === 'backend_disconnected') return;"],
  ])
  patch('RunIssuesDialog', 'website', [
    ['void handleInstall(item);', "if (window.modiffAuthoring) return website('models');\n                    void handleInstall(item);"],
    ['void handleRefresh();', "if (window.modiffAuthoring) return website('models');\n                    void handleRefresh();"],
    ['                  Install\n', '                  Browser models\n'],
    ['                  Refresh cache\n', '                  Browser storage\n'],
  ])
  patch('NodeInspectionDetails', '', [
    ['<p>Validation: {node.data.uiState.validationMessage}</p>', '<p>Desktop validation · {node.data.uiState.validationMessage}</p>'],
    ['<p>Error: {node.data.uiState.errorMessage}</p>', '<p>Desktop error · {node.data.uiState.errorMessage}</p>'],
    ['No execution recorded for this node.', 'No desktop execution recorded for this node.'],
    ['No cached outputs reported.', 'No desktop cache information.'],
    ['Reuse on the next run still requires matching execution inputs.', 'These diagnostics cover desktop runs. Browser model downloads appear in Models.'],
    ['These are the node\'s current diagnostics. Previous runs remain in history.', 'Review desktop requirements before exporting.'],
  ])
  patch('fields/FileBrowserField', 'desktop', [
    ['label="Open file browser"', 'label={allowImages ? "Choose PNG" : "Choose media on desktop"}'],
    ['disabled={props.disabled || uploadCount > 0}\n          onClick={() => {\n            const context',
      'disabled={!allowImages || props.disabled || uploadCount > 0}\n          onClick={() => {\n            if (!desktop) return fileInputRef.current?.click();\n            const context'],
    ['accept={mediaAcceptString(allowedMediaKinds)}', 'accept={desktop ? mediaAcceptString(allowedMediaKinds) : "image/png"}'],
    ['{sourceTools && (', '{desktop && sourceTools && ('],
    ['activationLabel="Upload files"\n        disabled={props.disabled || uploadCount > 0}',
      'activationLabel={allowImages ? "Upload PNG" : "Media requires desktop"}\n        disabled={!allowImages || props.disabled || uploadCount > 0}'],
    ['Drop files here to upload', "{allowImages ? 'Choose or drop a PNG · Up to 16 MB' : 'Audio and video inputs require MoDiff desktop'}"],
  ])

  // Desktop templates may load models, scripts or inputs absent from the
  // browser snapshot. Cards and detail previews stay usable. The existing
  // website prompt handles Open workflow and Review terms.
  patch('TemplateBrowserDialog', 'desktop', [
    ['if (!open || !descriptors.some((d) => d.evaluationOnly)) return;', 'if (!desktop || !open || !descriptors.some((d) => d.evaluationOnly)) return;'],
    ['<ModiffCheckbox\n                  label="Ready on this machine"',
      '{!desktop && <p className="text-xs text-modiff-subtle-text">Desktop templates · Preview only</p>}\n                {desktop && <ModiffCheckbox\n                  label="Ready on this machine"'],
    ['setReadyOnly(enabled);\n                    setSelectedTemplateId(null);\n                  }}\n                />',
      'setReadyOnly(enabled);\n                    setSelectedTemplateId(null);\n                  }}\n                />}'],
    ['{onOpenGenerator && (', '{desktop && onOpenGenerator && ('],
    ['<TemplateReadinessIcon\n              readiness={readiness}', '{desktop && <TemplateReadinessIcon\n              readiness={readiness}'],
    ['onAction={() => onReadinessAction(readiness)}\n            />', 'onAction={() => onReadinessAction(readiness)}\n            />}'],
    ['<section className="grid gap-2" data-testid={`template-readiness-${template.id}`}>',
      '{!desktop && <p className="text-sm text-modiff-subtle-text">Open this template on desktop for model installation, media and runtime checks.</p>}\n        {desktop && <><section className="grid gap-2" data-testid={`template-readiness-${template.id}`}>'],
    ['onClick={onOpenModels}>\n            Models\n          </ModiffButton>\n        </div>',
      'onClick={onOpenModels}>\n            Models\n          </ModiffButton>\n        </div></>}'],
  ])

  // A browser run consumes the reviewed starter. Partial execution and cache
  // eviction apply to the desktop engine only, even on restored workflows.
  patch('CustomNode', 'desktop', [
    ["isError ? 'Node error' : isStatus ? 'Node status' : 'Node warning'", "isError ? 'Desktop validation error' : isStatus ? 'Desktop status' : 'Desktop validation warning'"],
    ['title={validationMessage}', 'title={`Desktop validation · ${validationMessage}`}'],
    ['<div className="flex items-center gap-2 p-1 pr-6">', '{desktop && <div className="flex items-center gap-2 p-1 pr-6">'],
    ['</div>\n\n            {node.data.resizable', '</div>}\n\n            {node.data.resizable'],
    ['<ContextMenuItem\n            data-testid="node-menu-preview-branch"', '{desktop && <><ContextMenuItem\n            data-testid="node-menu-preview-branch"'],
    ['Run from node\n          </ContextMenuItem>', 'Run from node\n          </ContextMenuItem></>}'],
    ['<ContextMenuItem\n            data-testid="node-menu-recompute"', '{desktop && <><ContextMenuItem\n            data-testid="node-menu-recompute"'],
    ['Release node cache\n          </ContextMenuItem>', 'Release node cache\n          </ContextMenuItem></>}'],
  ])
  patch('SelectionToolbar', 'desktop', [
    ["label={createBlockDisabledReason || 'Create block from selection'}", "label={desktop ? createBlockDisabledReason || 'Create block from selection' : 'Create a reusable Block on desktop'}"],
    ['disabled={createBlockUnavailable}', 'disabled={!desktop || createBlockUnavailable}'],
    ['<ToolbarActionButton\n            label={singleActionNode?.data.blockInstanceV2', '{desktop && <ToolbarActionButton\n            label={singleActionNode?.data.blockInstanceV2'],
    ['<Play size={16} />\n          </ToolbarActionButton>', '<Play size={16} />\n          </ToolbarActionButton>}'],
    ['<ModiffMenuAction icon={<RefreshCcw size={15} />} onClick={() => void handleRecompute()}>',
      '{desktop && <><ModiffMenuAction icon={<RefreshCcw size={15} />} onClick={() => void handleRecompute()}>'],
    ['Release node cache\n                </ModiffMenuAction>', 'Release node cache\n                </ModiffMenuAction></>}'],
  ])
}
