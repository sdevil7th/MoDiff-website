// Interactive, isolated Chrome test. No service access, traces, cookie exports,
// request interception, login screenshots or interaction with the identity provider.
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { mkdir, writeFile } from 'node:fs/promises'
import { browserOptions } from './browser-options.mjs'
import { audit } from '../scripts/release.mjs'
import { policyFailures } from './private-origin.mjs'
import pkg from '../package.json' with { type: 'json' }

const rehearsal = process.argv[2] === '--rehearse'
const { edition, build } = audit()
assert.equal(process.argv.length, rehearsal ? 4 : 3)
const local = rehearsal ? await (await import('./session-fixture.mjs')).fixture(process.argv[3]) : null
const origin = local?.origin ?? process.argv[2]
if (!rehearsal) assert.match(origin, /^https:\/\/[a-z0-9.-]+\.chatgpt\.site$/)
const record = { origin, rehearsal, version: pkg.version, edition, build, platform: process.platform }
const out = rehearsal ? 'output/private/session-rehearsal.json' : 'output/private/owner-session.json'
await mkdir('output/private', { recursive: true })
const save = () => writeFile(out, JSON.stringify(record, null, 2))
const browser = await chromium.launch({ ...browserOptions(), headless: rehearsal })
try {
  record.browser = browser.version()
  const ctx = await browser.newContext({
    viewport: rehearsal ? { width: 1440, height: 960 } : null,
    serviceWorkers: 'block',
  })
  if (rehearsal) {
    await ctx.route('**/*', (route) => {
      const u = new URL(route.request().url())
      return u.origin === origin || ['blob:', 'data:'].includes(u.protocol) ? route.continue() : route.abort()
    })
  }
  const page = await ctx.newPage()
  page.setDefaultTimeout(75000)
  const login = async (response) => {
    assert.equal(response.status(), 401)
    await page.getByText('Continue with ChatGPT', { exact: true }).first().waitFor()
    assert.equal(await page.locator('meta[name="modiff-version"]').count(), 0)
    return response.status()
  }
  record.before = await login(await page.goto(origin + '/'))
  await save()
  if (rehearsal) await page.getByRole('button', { name: 'Continue with ChatGPT' }).click()
  else console.log('Sign-in window ready. Complete sign-in and leave the Studio tab open.')
  // Inspect only the application's final root page. The user handles the entire login.
  const version = page.locator('meta[name="modiff-version"]')
  await version.waitFor({ state: 'attached', timeout: rehearsal ? 15000 : 0 })
  assert.equal(new URL(page.url()).origin, origin)
  assert.equal(await version.getAttribute('content'), pkg.version)
  const checkEdition = async (root) => {
    assert.equal(await root.locator('meta[name="modiff-edition"]').getAttribute('content'), edition)
  }
  await checkEdition(page)
  const editor = page.frameLocator('iframe')
  const template = editor.getByRole('button', { name: /^Text to image/ })
  await template.waitFor()
  await checkEdition(editor)
  record.signedIn = true
  await save()
  console.log('Owner reached Studio. Testing save, reload, direct entry and sign-out.')
  await page.getByRole('button', { name: 'Quick start', exact: true }).click()
  await page
    .getByRole('dialog', { name: 'Quick start' })
    .getByRole('link', { name: /^Build a workflow/ })
    .click()
  await template.click()
  const prompt = editor.locator('.react-flow__node').getByRole('textbox', { name: 'Prompt *', exact: true })
  const draft = 'A paper sailboat under a crescent moon'
  await prompt.click()
  await prompt.fill(draft)
  await prompt.blur()
  await editor.getByRole('button', { name: /Save Text to image/ }).click()
  const mine = editor.getByRole('button', { name: 'My workflows', exact: true })
  if (!(await mine.isVisible())) {
    await editor.getByRole('button', { name: 'Workflow library', exact: true }).click()
  }
  await mine.click()
  await editor.getByRole('button', { name: 'Text to image', exact: true }).waitFor()
  const [shell, catalog] = await Promise.all([page.reload(), page.waitForResponse(origin + '/studio/nodes.bin')])
  const checkSite = async (response) => {
    const path = new URL(response.url()).pathname
    assert.equal(response.status(), 200)
    assert.deepEqual(policyFailures(path, new Headers(response.headers())), [])
    return response.status()
  }
  record.shell = await checkSite(shell)
  record.catalog = await checkSite(catalog)
  await prompt.waitFor()
  assert.equal(await prompt.inputValue(), draft)
  assert.equal(await editor.locator('.react-flow__node').count(), 4)
  record.draftRestored = true
  await save()
  record.direct = await checkSite(await page.goto(origin + '/studio/'))
  await checkEdition(page)
  await page
    .getByTestId('studio-run')
    .or(page.getByRole('button', { name: /^Text to image/ }))
    .first()
    .waitFor()
  await save()
  // Sign out only this disposable Site session via the platform's canonical URL.
  await page.goto(origin + '/signout-with-chatgpt?return_to=%2F')
  record.after = await login(await page.goto(origin + '/'))
  record.catalogAfter = await login(await page.goto(origin + '/studio/nodes.bin'))
  record.complete = true
  await save()
  console.log(rehearsal ? 'Local cookie rehearsal passed' : 'Owner session passed', record)
} catch (error) {
  // Never emit URL parameters, page text, headers, or a login call log.
  console.error('Session incomplete', error.name, 'Last completed checks', Object.keys(record))
  if (rehearsal) console.error(error)
  process.exitCode = 1
} finally {
  await browser.close()
  local?.close()
}
