/* Website-only transport for the pinned MoDiff editor in an isolated frame.
 * No workflow execution, worker impersonation, account access or localhost calls.
 * Keep the original client and its workflow schema intact.
 */
;(() => {
  'use strict'
  // Studio is the inner frame. Only the same-origin shell may embed it in
  // a Static Space, with the optional Hub wrapper checked by allowSpaceShell.
  const space = location.origin === 'https://sourav-das-modiff.static.hf.space' || location.origin === 'http://127.0.0.1:4963'
  if (space && self !== top) {
    let trusted = false
    try {
      const chain = location.ancestorOrigins
      trusted = parent.location.origin === location.origin &&
        (parent === top || (chain?.length === 2 && chain[1] === 'https://huggingface.co'))
    } catch {
      // A cross-origin parent is never the MoDiff shell.
    }
    if (!trusted) {
      document.documentElement.dataset.frameBlocked = ''
      window.stop()
      return
    }
  }
  const readAsset = window.fetch.bind(window)
  const base = new URL('/studio/', location.origin)
  const reply = (data, status = 200) => Response.json(data, { status })
  const message = 'This tool needs the installed MoDiff app. Use the browser generator for a new image.'
  const unavailable = (reason = message, status = 409) => reply({ error: true, message: reason }, status)
  const blocked = {
    status: 'needs_setup',
    readiness: 'needs_setup',
    canAutoRun: false,
    blockingReason: message,
    statusLabel: 'Desktop only',
  }
  const catalog = new Map()
  const integrity = /* catalog integrity */ {}
  const images = new Map()
  const posters = /* local thumbnails */ {}
  const gallery =
    'https://huggingface.co/datasets/sourav-das/modiff-template-gallery/resolve/2665007be6e2f914d83b94655acf1ecf1f5cd792/template-gallery/'

  // Static Spaces redirect large binaries to the Hub CDN. Check the exact
  // packaged bytes before decompressing, including on a same-origin response.
  async function readSnapshot(name) {
    const pin = integrity[name]
    const url = new URL(name + '.bin', base)
    const response = await readAsset(url, {
      credentials: space ? 'omit' : 'same-origin',
      referrerPolicy: 'no-referrer',
      mode: space ? 'cors' : 'same-origin',
      redirect: space ? 'follow' : 'error',
    })
    const invalid = new Error('Could not verify the Studio catalog. Reload MoDiff to try again.')
    if (response.status !== 200 || !response.body) throw invalid
    if (response.url !== url.href) {
      const cdn = URL.parse(response.url)
      if (!space || !cdn || cdn.protocol !== 'https:' || !cdn.hostname.endsWith('.cdn.hf.co') ||
          cdn.username || cdn.password || cdn.port) throw invalid
    }
    const reader = response.body.getReader()
    const bytes = new Uint8Array(pin.bytes)
    let offset = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (offset + value.length > bytes.length) {
        await reader.cancel().catch(() => {})
        throw invalid
      }
      bytes.set(value, offset)
      offset += value.length
    }
    if (offset !== pin.bytes) throw invalid
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
    if (Array.from(hash, (byte) => byte.toString(16).padStart(2, '0')).join('') !== pin.sha256) throw invalid
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))
    return new Response(stream).json()
  }

  function snapshot(name) {
    if (!catalog.has(name)) {
      const loading = readSnapshot(name)
      catalog.set(name, loading)
      loading.catch(() => catalog.delete(name))
    }
    return catalog.get(name)
  }
  // There is no active backend. Stay visibly disconnected and do not retry on a timer.
  class OfflineSocket extends EventTarget {
    static CONNECTING = 0
    static OPEN = 1
    static CLOSING = 2
    static CLOSED = 3
    readyState = 3
    send() {
      throw new DOMException(message, 'InvalidStateError')
    }
    close() {}
  }

  function alertUser(text, offer = false) {
    document.getElementById('browser-editor-note')?.remove()
    const toast = document.createElement('section')
    toast.setAttribute('role', 'status')
    toast.id = 'browser-editor-note'
    const button = (label, action) => {
      const node = document.createElement('button')
      node.type = 'button'
      node.textContent = label
      node.onclick = () => {
        toast.remove()
        action?.()
      }
      toast.append(node)
    }
    const description = document.createElement('span')
    description.textContent = text
    toast.append(description)
    if (offer) button('Generate in Playground', generate)
    button('Dismiss')
    const layer =
      document.querySelector('[data-testid="template-browser-header"]') ||
      document.querySelector('[aria-modal="true"]') ||
      document.body
    layer.append(toast)
    setTimeout(() => toast.remove(), 9000)
  }
  const parentMessage = (type) => {
    if (parent !== window) parent.postMessage({ type }, location.origin)
  }
  function generate() {
    if (parent !== window) parentMessage('modiff:generate')
    else location.assign('/playground/')
  }
  // Persist each native workflow snapshot locally without rebuilding the graph.
  const docsPrefix = 'modiff.website.document.'
  function documents(path, method, body) {
    if (path === '/workflows' && method === 'GET') {
      const workflows = []
      for (const key of Object.keys(localStorage))
        if (key.startsWith(docsPrefix)) {
          if (!/^[\w-]{1,128}$/.test(key.slice(docsPrefix.length))) continue
          let item
          try {
            item = JSON.parse(localStorage.getItem(key))
          } catch {
            continue
          }
          if (item?.id && docsPrefix + item.id === key && item.snapshot) {
            const { id, title, intent, source, sourceLabel, createdAt, updatedAt, revision } = item
            workflows.push({ id, title, intent, source, sourceLabel, createdAt, updatedAt, revision })
          }
        }
      return reply({ workflows: workflows.sort((a, b) => b.updatedAt - a.updatedAt) })
    }
    const id = path.slice('/workflows/'.length)
    if (!/^[\w-]{1,128}$/.test(id)) return unavailable('Invalid workflow ID.', 400)
    const key = docsPrefix + id
    const current = JSON.parse(localStorage.getItem(key))
    if (method === 'GET') return current ? reply(current) : unavailable('Workflow not saved here.', 404)
    if (method === 'DELETE') {
      localStorage.removeItem(key)
      return reply({ error: false })
    }
    if (method === 'PUT' && Array.isArray(body?.snapshot?.nodes) && Array.isArray(body?.snapshot?.edges)) {
      const { snapshot, title, intent = 'saved', source, sourceLabel, createdAt } = body
      if (intent !== 'draft' && intent !== 'saved') return unavailable('Workflow intent must be draft or saved.', 400)
      const item = {
        id,
        snapshot,
        title,
        // Match desktop Save. A queued autosave can update the snapshot but
        // cannot return a saved workflow (including a legacy one) to drafts.
        intent: current && current.intent !== 'draft' ? 'saved' : intent,
        source,
        sourceLabel,
        createdAt,
        updatedAt: Date.now(),
        revision: (current?.revision || 0) + 1,
      }
      try {
        localStorage.setItem(key, JSON.stringify(item))
      } catch {
        return unavailable('Browser storage is full. Export the workflow JSON to keep a copy.', 507)
      }
      return reply(item)
    }
    return unavailable()
  }

  async function media(form) {
    const file = form?.get('file')
    if (!(file instanceof File) || file.type !== 'image/png' || file.size > 16 * 1024 * 1024)
      return unavailable('The browser editor accepts PNG images up to 16 MB. Other media needs desktop MoDiff.')
    const info = new DataView(await file.slice(0, 24).arrayBuffer())
    if (
      info.byteLength < 24 ||
      info.getUint32(0) !== 0x89504e47 ||
      info.getUint32(4) !== 0x0d0a1a0a ||
      info.getUint32(12) !== 0x49484452 ||
      info.getUint32(16) * info.getUint32(20) > 16777216
    )
      return unavailable('Use a valid PNG up to 16 megapixels.')
    const bitmap = await createImageBitmap(file)
    bitmap.close()
    if (images.size >= 16)
      return unavailable(
        'This session already has 16 pictures. Download the pictures you want to keep and reload to start again.',
      )
    const path = '@data/images/web-' + crypto.randomUUID().slice(-12) + '.png'
    images.set(path, { url: URL.createObjectURL(file), file })
    return reply({ path })
  }

  async function metadata(path, data) {
    if (path === '/operations/task-starter') {
      const entries = await snapshot('tasks')
      if (!data.preferredProfileId && Object.hasOwn(entries, data.task)) return reply(entries[data.task])
      return unavailable(
        'No matching offline starter. Open an empty workflow, add nodes manually, or use the desktop app.',
      )
    }
    const all = await snapshot('operations')
    const key = [data.pipelineClass, data.task, data.executionProfileId || ''].join('/')
    const entry = all[key]
    if (!entry || data.authoringRecipeId || data.repository)
      return unavailable(
        'This recipe requires additional desktop model metadata. Use the Guide or another workflow task.',
      )
    if (path === '/operations/starter') return reply(entry)
    const selected = entry.nodes.find((n) => n.operation.operationId === data.operationId)
    return selected
      ? reply({ schemaVersion: 1, ...selected })
      : unavailable('The desktop catalog is required for this operation.')
  }

  async function route(input, init = {}) {
    const url = new URL(input instanceof Request ? input.url : input, location.href)
    const path = url.pathname
    const method = (init.method || input.method || 'GET').toUpperCase()
    if (method === 'GET' && url.href === gallery + 'manifest.json') return reply(await snapshot('gallery'))
    if (url.origin !== location.origin) return unavailable()
    if (method === 'GET') {
      switch (path) {
        case '/nodes':
          return reply(await snapshot('nodes'))
        case '/model_capabilities':
          return reply(await snapshot('catalog'))
        case '/runtime/status':
          return reply({
            workerControl: { available: false, address: null },
            runtime_profile: { execution_ready: false },
            hardware: { devices: [] },
          })
        case '/runtime/optional-runtimes':
          return reply({
            schemaVersion: 1,
            profiles: [],
            activeInstallJob: null,
            overlay: {
              environments: [],
              state: { activeEnvironmentId: null, previousEnvironmentId: null },
              processLoadStatus: 'base',
            },
          })
        case '/model_cache/diagnostics':
          return reply({ locations: [] })
        case '/custom_modules':
          return reply({ modules: [] })
        case '/queue':
          return reply({ current: null, queued: {}, recent: [] })
        case '/studio_outputs':
          return reply({ outputs: [], previewSlots: [] })
        case '/hf_cache':
        case '/local_models':
        case '/graphs':
        case '/listgraphs':
          return reply([])
        case '/studio/blocks':
          return reply({ blocks: [] })
        case '/preview': {
          const object = images.get(url.searchParams.get('file'))
          return object ? readAsset(object.url) : unavailable('Choose the PNG again on Media Input.', 404)
        }
      }
    }
    if (path === '/file' && method === 'POST') return media(init.body)
    if (typeof init.body === 'string' && init.body.length > 12_000_000)
      return unavailable('Document too large.', 413)
    let data = {}
    if (typeof init.body === 'string') {
      try {
        data = JSON.parse(init.body)
      } catch {
        return unavailable('Expected JSON.', 400)
      }
      if (!data || typeof data !== 'object') return unavailable('Expected a document.', 400)
    }
    if (path === '/workflows' || path.startsWith('/workflows/')) return documents(path, method, data)
    if (method === 'POST') {
      if (['/operations/resolve', '/operations/task-starter', '/operations/starter'].includes(path))
        return metadata(path, data)
      if (path === '/auto_resource/plans') return reply({ plans: (data.forms ?? []).map(() => blocked) })
      if (path === '/auto_resource/plan') return reply(blocked)
      // Loading a PNG asks whether desktop-authored mask layers should appear.
      // Browser images have no desktop editing sidecar or extra output sockets.
      if (
        path === '/fields/action' &&
        data.module === 'modules.Image' &&
        data.action === 'Load' &&
        data.fn === 'show_authored_outputs'
      )
        return reply({ skipped: true })
      if (path === '/graph' || path === '/auto_resource/workflow') alertUser(message, true)
    }
    return unavailable()
  }
  const request = async (input, init) => {
    init?.signal?.throwIfAborted()
    const response = await route(input, init)
    init?.signal?.throwIfAborted()
    return response
  }

  window.modiffLocalTransport = Object.freeze({
    fetch: request,
    OfflineSocket,
    image: (path) => images.get(path)?.file,
  })

  // The native Media Input preview uses <img src="/preview?file=..."> rather than fetch.
  // Resolve only local object URLs and reviewed packaged assets before assigning src.
  const missing =
    'data:image/svg+xml,' +
    encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 180"><rect fill="#151f32" width="320" height="180"/><text fill="#d1dce8" font-size="14" font-family="sans-serif" x="160" y="92" text-anchor="middle">Preview available in MoDiff desktop</text></svg>',
    )
  function asset(raw) {
    const source = String(raw)
    if (source.startsWith('blob:') || source.startsWith('data:')) return source
    if (source.startsWith(gallery)) return posters[source.slice(gallery.length)] || missing
    if (!URL.canParse(source, location.href)) return missing
    const url = new URL(source, location.href)
    if (url.origin === location.origin && url.pathname === '/preview')
      return images.get(url.searchParams.get('file'))?.url || missing
    if (url.origin === location.origin && /^\/(studio\/)?assets\/[\w.-]+$/.test(url.pathname))
      return url.pathname.replace(/^\/assets\//, '/studio/assets/')
    return missing
  }
  for (const proto of [HTMLImageElement.prototype, HTMLMediaElement.prototype, HTMLSourceElement.prototype]) {
    const original = proto.setAttribute
    proto.setAttribute = function (name, value) {
      return original.call(this, name, ['src', 'poster'].includes(name.toLowerCase()) ? asset(value) : value)
    }
    const descriptor = Object.getOwnPropertyDescriptor(proto, 'src')
    if (descriptor?.set)
      Object.defineProperty(proto, 'src', {
        ...descriptor,
        set(value) {
          descriptor.set.call(this, asset(value))
        },
      })
  }

  const video = HTMLVideoElement.prototype
  const poster = Object.getOwnPropertyDescriptor(video, 'poster')
  if (poster?.set)
    Object.defineProperty(video, 'poster', {
      ...poster,
      set(value) {
        poster.set.call(this, asset(value))
      },
    })

  async function waitFor(read) {
    const deadline = Date.now() + 20000
    while (Date.now() < deadline) {
      const result = read()
      if (result) return result
      await new Promise((ok) => setTimeout(ok, 60))
    }
    throw new Error('Studio could not load the authoring catalog.')
  }
  function fitMobile() {
    if (innerWidth < 800)
      document.querySelector('button[aria-label="Collapse workspace"][aria-expanded="true"]')?.click()
  }
  // Use the same top bar action for keyboard and palette commands. In
  // particular, the shortcut must never bypass the review/download dialog.
  function invokeStudio(action) {
    const button = document.querySelector('[data-testid="studio-' + action + '"]')
    if (button && !button.disabled) button.click()
    else alertUser(button?.title || (action === 'run' ? 'Choose a browser model to enable Run.' : 'No browser task running.'))
  }
  window.addEventListener('modiff:studio-run', () => invokeStudio('run'))
  window.addEventListener('modiff:studio-stop', () => invokeStudio('stop'))
  window.addEventListener(
    'keydown',
    (event) => {
      if (
        event.key !== 'Enter' ||
        !(event.ctrlKey || event.metaKey) ||
        event.altKey ||
        event.shiftKey ||
        event.isComposing ||
        event.defaultPrevented ||
        document.querySelector('[aria-modal="true"],dialog[open]')
      )
        return
      event.preventDefault()
      event.stopImmediatePropagation()
      if (!event.repeat) invokeStudio('run')
    },
    true,
  )

  // Templates call model-dependent desktop actions during construction. Stop
  // before opening a partial workflow, preserving the current canvas and terms.
  document.addEventListener(
    'click',
    (event) => {
      const link = event.target.closest('a[href]')
      if (link && !link.hasAttribute('download') && link.origin !== location.origin) {
        event.preventDefault()
        event.stopImmediatePropagation()
        alertUser(
          'External links stay closed in the browser editor. See the desktop app for the full documentation.',
        )
        return
      }
      const button = event.target.closest('button')
      if (!button) return
      const label = button.textContent.trim()
      const desktopTemplate =
        button.matches('[data-testid^="template-browser-create-"]') ||
        (button.closest('[data-testid^="expert-template-"]') && ['Open workflow', 'Review terms'].includes(label))
      if (desktopTemplate || button.getAttribute('aria-label') === 'Play video preview') {
        event.preventDefault()
        event.stopImmediatePropagation()
        alertUser(
          desktopTemplate
            ? 'Opening a model template needs desktop MoDiff. To edit a graph here, close Templates and choose a task under New.'
            : 'Full video previews are available in desktop MoDiff.',
          desktopTemplate,
        )
      }
    },
    true,
  )
  window.addEventListener('DOMContentLoaded', () => {
    waitFor(
      () =>
        window.modiffAuthoring?.version === 1 &&
        window.modiffAuthoring.ready() &&
        document.querySelector('[data-testid="workflow-task-text_to_image"],.react-flow__node,.react-flow__pane'),
    )
      .then(() => {
        fitMobile()
        parentMessage('modiff:studio-ready')
      })
      .catch(() => parentMessage('modiff:studio-error'))
  })
})()
