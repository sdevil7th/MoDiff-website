import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

function layout(graph) {
  return {
    nodes: graph.nodes.map(({ id, position, data }) => ({
      id,
      position,
      module: data.module,
      action: data.action,
      file: data.params.file?.value,
      resize: [data.params.resize_width?.value, data.params.resize_height?.value],
    })),
    edges: graph.edges.map(({ source, sourceHandle, target, targetHandle }) => ({
      source,
      sourceHandle,
      target,
      targetHandle,
    })),
  }
}

export async function desktopImport({
  kind,
  page,
  base,
  app,
  record,
  button,
  download,
  filename,
  fileHash,
  hash,
  pkg,
  store,
}) {
  const save = (name, payload) => store(kind + '-' + name, payload)
  const get = async (path) => {
    const response = await page.request.get(base + path)
    assert(response.ok(), path + ' status ' + response.status())
    return response.json()
  }
  const idle = async () => {
    const state = await get('/queue')
    assert.deepEqual(state.queued, {})
    assert.equal(state.current, null)
  }
  const selectFile = async (element, name) => {
    const [choice] = await Promise.all([page.waitForEvent('filechooser'), element.click()])
    await choice.setFiles(filename(name))
  }
  const posted = (route) =>
    page.waitForResponse((r) => r.url() === base + route && r.request().method() === 'POST')
  let submitted = 0
  page.on('request', (r) => {
    if (r.url() === base + '/graph' && r.method() === 'POST') submitted++
  })
  // A fresh backend discovers the runtime and node registry lazily. Wait for
  // both before loading desktop so its control discovery can see this server
  // has no supervisor. Never connect to any process on the adjacent port.
  const health = await get('/health')
  save('health', health)
  assert.equal(health.ready, true)
  assert.equal(health.workerControl.available, false)
  await get('/nodes')
  const response = await page.goto(base, { waitUntil: 'domcontentloaded' })
  assert.equal(hash(await response.body()), record.desktopIndex)
  await button(page, 'Open guide').waitFor({ timeout: 50000 })
  await idle()
  const launcher = page.getByTestId('task-launcher')
  if (kind === 'json') {
    await selectFile(button(launcher, 'Import workflow file'), 'workflow.json')
  } else {
    await page.keyboard.press('Escape')
    await launcher.waitFor({ state: 'hidden' })
    await button(page, 'Gallery').first().click()
    await selectFile(page.getByTestId('gallery-import-workflow'), 'workflow.png')
  }
  await button(page, 'Upload files').waitFor()
  const nodes = page.locator('.react-flow__node')
  assert.equal(await nodes.count(), 3)
  await page.locator('.react-flow__edge').nth(1).waitFor()
  assert.equal(await page.locator('.react-flow__edge').count(), 2)
  const proc = nodes.filter({ hasText: 'Process Image' }).first()
  for (const name of ['Resize Width', 'Resize Height']) {
    assert.equal(await proc.getByRole('textbox', { name, exact: true }).inputValue(), '512')
  }
  await page.screenshot({ path: filename(kind + '-import.png') })
  await page.getByTestId('topbar-export').click()
  const reexport = JSON.parse(
    await download(page, page.getByTestId('topbar-export-workflow-package'), kind + '-reexport.json'),
  )
  assert.deepEqual(layout(reexport.graph), layout(pkg.graph))
  const source = nodes.filter({ hasText: 'Media Input' }).first()
  assert.equal(await source.locator('img').count(), 0)
  const [file] = await Promise.all([posted('/file'), selectFile(button(source, 'Upload files'), 'source.png')])
  assert(file.ok())
  const upload = await file.json()
  save('upload', upload)
  const input = fs.readFileSync(filename('source.png'))
  assert.equal(upload.media.sha256, record.sourceHash)
  assert.equal(upload.media.width, input.readUInt32BE(16))
  assert.equal(upload.media.height, input.readUInt32BE(20))
  assert.match(upload.path, /^@data\/images\/[\w.-]+\.png$/)
  assert.equal(fileHash(path.join(app, 'test-run', upload.path.slice(1))), record.sourceHash)
  await button(source, 'Edit image and guides').waitFor()
  await source
    .locator('img')
    .first()
    .evaluate((i) => i.decode())
  await button(page, 'Run current graph').waitFor()
  await idle()
  assert.equal(submitted, 0, 'Importing a draft must not queue a task')
  const [graph] = await Promise.all([posted('/graph'), page.getByTestId('studio-run').click()])
  assert(graph.ok())
  const payload = graph.request().postDataJSON()
  save('submitted', payload)
  const items = Object.entries(payload.nodes)
  assert.deepEqual(
    items.map(([, n]) => n.module + '.' + n.action),
    ['modules.Image.Load', 'modules.ImageOperations.ProcessImage', 'modules.Image.Preview'],
  )
  const resize = items[1][1].params
  assert.deepEqual(items[0][1].params.file.value, [upload.path])
  assert.deepEqual([resize.resize_fit_mode.value, resize.resize_resampling.value], ['contain', 'lanczos'])
  assert.equal(resize.image.sourceId, items[0][0])
  assert.equal(items[2][1].params.image.sourceId, items[1][0])
  assert.deepEqual([resize.resize_width.value, resize.resize_height.value], [512, 512])
  const id = (await graph.json()).task_id
  assert(id)
  const target = nodes.filter({ hasText: 'Preview Image' }).first().locator('img').first()
  await target.waitFor()
  const info = await target.evaluate(async (i) => {
    await i.decode()
    return { src: i.src, w: i.naturalWidth, h: i.naturalHeight }
  })
  // The native guide uses contain. The square generator output fills the
  // frame while the bundled landscape keeps its original aspect ratio.
  const sides = [upload.media.width, upload.media.height]
  const output = sides.map((side) => Math.round((512 * side) / Math.max(...sides)))
  assert.deepEqual([info.w, info.h], output)
  assert.equal(new URL(info.src).origin, base)
  const media = await page.request.get(info.src)
  assert(media.ok())
  const bytes = await media.body()
  fs.writeFileSync(filename(kind + '-preview.webp'), bytes)
  const receipt = await get('/runs/' + encodeURIComponent(id))
  save('receipt', receipt)
  assert.equal(receipt.task.status, 'completed')
  assert.equal(receipt.task.task_id, id)
  assert(JSON.stringify(receipt.outputs).includes(record.sourceHash))
  const result = receipt.outputs.find(
    (o) => o.taskId === id && o.nodeId === items[2][0] && o.fieldKey === 'preview',
  ).mediaItems[0]
  assert.equal(result.taskId, id)
  // Desktop may already have replaced the live preview with its persisted URL.
  // Both addresses must belong to this exact receipt and serve the same bytes.
  const links = [result.value, result.url].map((value) => base + value)
  assert(links.includes(info.src))
  for (const link of links) {
    assert.equal(new URL(link).origin, base)
    const image = await page.request.get(link)
    assert(image.ok())
    assert.equal(hash(await image.body()), hash(bytes))
  }
  assert.deepEqual([result.width, result.height], output)
  assert.equal(result.mediaHash, 'sha256:bytes:' + hash(bytes))
  const data = path.resolve(app, 'test-run', 'data')
  const disk = fs.realpathSync(path.join(app, 'test-run', result.backendPath.slice(1)))
  assert(disk.startsWith(data + path.sep))
  assert.equal(fileHash(disk), hash(bytes))
  assert.equal(submitted, 1)
  await idle()
  await button(page, 'Arrange graph').click()
  await page.waitForTimeout(700)
  await button(page, 'Fit workflow in view').click()
  await page.waitForTimeout(700)
  await page.screenshot({ path: filename(kind + '-result.png') })
  console.log('Verified desktop import, explicit relink and run', kind, id)
  return {
    kind,
    id,
    input: [upload.media.width, upload.media.height],
    output: [info.w, info.h],
    outputHash: hash(bytes),
  }
}
