// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Clicks through the real program in a real browser, with a desk lamp as the
// project. Pictures are kept in test/browser/shots.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

const { chromium } = createRequire(import.meta.url)('playwright')
const here = import.meta.dirname
const shots = path.join(here, 'shots')
mkdirSync(shots, { recursive: true })
const tmp = mkdtempSync(path.join(tmpdir(), 'workbench-test-'))
const url = 'http://127.0.0.1:7499'
const lamp = (n) => path.join(here, 'lamp', n)

const server = spawn(path.join(here, '../../bin/workbench'), ['serve', '--listen', '127.0.0.1:7499'], { env: { ...process.env, WORKBENCH_DATA: path.join(tmp, 'data') }, stdio: ['ignore', 'pipe', 'pipe'] })
let log = ''
server.stdout.on('data', (d) => (log += d))
server.stderr.on('data', (d) => (log += d))
for (let i = 0; i < 50 && !log.includes('running'); i++) await new Promise((r) => setTimeout(r, 100))

const browser = await chromium.launch({ args: ['--no-proxy-server', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] })
const context = await browser.newContext({ viewport: { width: 1280, height: 860 }, colorScheme: 'dark', acceptDownloads: true })
context.setDefaultTimeout(6000)
const page = await context.newPage()
const trouble = []
page.on('pageerror', (e) => trouble.push(e.message))
page.on('console', (m) => m.type() === 'error' && trouble.push(m.text()))

let last = Date.now()
const step = (name) => {
  console.log(`ok  ${name} (${((Date.now() - last) / 1000).toFixed(1)} s)`)
  last = Date.now()
}
const shot = (name) => page.screenshot({ path: path.join(shots, `${name}.png`) })
const press = (name) => page.getByRole('button', { name, exact: true }).click()
const choose = async (button, files) => {
  const [c] = await Promise.all([page.waitForEvent('filechooser'), press(button)])
  await c.setFiles(files)
}
const newProject = async (name) => {
  await page.goto(url)
  await page.getByLabel('Name of the project').fill(name)
  await press('Create project')
  await page.getByRole('heading', { name }).waitFor()
}
const row = (name) => page.locator('.row', { hasText: name })
const toast = (text) => page.locator('.toast.on', { hasText: text }).waitFor()
/** Taps over the 3D view until the instruction changes. */
const tapUntil = async (text) => {
  const b = await page.locator('.view canvas').boundingBox()
  for (let y = 0.3; y < 0.95; y += 0.035)
    for (let x = 0.15; x < 0.9; x += 0.022) {
      await page.mouse.click(b.x + b.width * x, b.y + b.height * y)
      if ((await page.locator('.say-step').innerText()) !== text) return
    }
  throw new Error(`nothing to tap at "${text}"`)
}

try {
  // The first start.
  await page.goto(url)
  await page.getByLabel('Setup code').fill('WRONG-CODE')
  await page.getByLabel('New password').fill('a lamp in the evening')
  await press('Start')
  await page.getByText('This setup code is not right').waitFor()
  await page.getByLabel('Setup code').fill(readFileSync(path.join(tmp, 'data/setup-code'), 'utf8').trim())
  await shot('welcome')
  await press('Start')
  await page.getByText('Your bench is empty').waitFor()
  trouble.length = 0 // the refused code is logged by the browser
  step('setup')

  // Loose STL files, one of them drawn in inches.
  await newProject('Desk lamp')
  await press('Add 3D files')
  await choose('Choose files', ['base', 'column', 'joint', 'arm', 'shade', 'ring'].map((n) => lamp(`${n}.stl`)))
  await page.getByLabel('How many of joint').fill('2')
  await press('Add 6 files')
  await page.getByText('6 parts added').waitFor()
  await press('Show the project')
  assert.equal(await page.locator('.row').count(), 6)
  step('import')

  // States: one click, counted pieces, undo.
  await row('joint').click()
  await press('Printed 0')
  await toast('joint: one more printed.')
  await page.getByText('1 of 2 printed.', { exact: false }).first().waitFor()
  await page.locator('.toast button').click()
  await page.getByText('0 of 2 printed.', { exact: false }).first().waitFor()
  await row('shade').click()
  await press('Printed')
  await page.getByText('1 of 7 pieces printed').waitFor()
  await row('ring').click()
  await press('Print this next')
  await page.locator('.next h2', { hasText: 'ring' }).waitFor()
  step('states')

  // By screw holes.
  await row('joint').click()
  await press('Put in place (2 left)')
  const first = 'Tap a yellow dot: a hole of the part you are placing.'
  await page.getByText(first).waitFor()
  await page.waitForTimeout(400)
  await tapUntil(first)
  await page.waitForTimeout(200)
  await shot('place')
  await tapUntil('Now tap a blue dot: the hole it belongs on.')
  await page.getByText('It hangs on that hole.', { exact: false }).waitFor()
  await press('Flip')
  await press('Turn a little')
  await press('Keep it here')
  await page.getByRole('button', { name: 'Put in place (1 left)' }).waitFor()
  // By hand.
  await press('Put in place (1 left)')
  await press('By hand')
  await press('10 mm')
  await press('Up')
  await press('Left')
  await page.getByRole('group', { name: 'Handles' }).getByRole('button', { name: 'Turn' }).click()
  await press('Tip back')
  await shot('by-hand')
  await press('Keep it here')
  await page.locator('.row', { hasText: 'joint' }).getByText('No place').waitFor({ state: 'detached' })
  step('placing')

  // Details, a sliced file, a new version.
  await row('column').click()
  await press('Details')
  const sliced = path.join(tmp, 'plate.gcode')
  writeFileSync(sliced, '; HEADER_BLOCK_START\n; BambuStudio 02.00.00.00\n; model printing time: 1h 50m 0s; total estimated time: 2h 0m 0s\n; total filament weight [g] : 60.00\n; HEADER_BLOCK_END\nG28\n; filament_type = PETG\n')
  await choose('Read from a sliced file', sliced)
  await page.getByLabel('How many of this part are on the plate?').fill('2')
  await press('Use these numbers')
  assert.equal(await page.getByLabel('Hours').inputValue(), '1')
  assert.equal(await page.getByLabel('Grams').inputValue(), '30')
  assert.equal(await page.getByLabel('Material').inputValue(), 'PETG')
  await shot('details')
  await press('Save')
  await page.getByText('PETG, 1 h and 30 g', { exact: false }).waitFor()
  await row('shade').click()
  await press('Details')
  await page.getByText('Model file', { exact: false }).click()
  await press('Upload a new version')
  await choose('Choose the new file', lamp('ring.stl'))
  await page.getByText('Does it have to be printed again?').waitFor()
  await shot('version')
  await press('Yes, print it again')
  await page.getByText('0 of 7 pieces printed').waitFor()
  await press('Details')
  await page.getByText('Model file and 2 versions').waitFor()
  await press('Close')
  step('details and versions')

  // The home page shows the picture; then leave the bench and come back.
  await page.waitForTimeout(2500)
  await page.getByRole('link', { name: 'Back to projects' }).click()
  await page.locator('.hero img.on-dark').waitFor()
  await shot('home')
  await page.goBack()
  await press('Project options')
  const [d] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: 'Download this project' }).click()])
  const zip = path.join(tmp, 'lamp.zip')
  await d.saveAs(zip)
  await press('Archive this project')
  await toast('Desk lamp is archived.')
  await page.getByText('1 finished project').click()
  await shot('archived')
  const [open] = await Promise.all([page.waitForEvent('filechooser'), press('Open a downloaded project')])
  await open.setFiles(zip)
  await page.getByText('0 of 7 pieces printed').waitFor()
  await press('Project options')
  await page.getByText('Delete this project').click()
  assert.ok(await page.getByRole('button', { name: 'Delete project forever' }).isDisabled())
  await page.getByLabel('Type Desk lamp to continue').fill('Desk lamp')
  await press('Delete project forever')
  await toast('Desk lamp is deleted.')
  step('archive, download, open, delete')

  // A STEP file keeps its places; its reader runs under a rule of its own.
  await newProject('Lamp from CAD')
  await press('Add 3D files')
  await choose('Choose files', lamp('lamp.step'))
  await page.getByRole('button', { name: /^Add 1 file$/ }).click()
  await page.getByText(/parts? added/).waitFor()
  assert.equal(await page.getByText('no place yet').count(), 0)
  await press('Show the project')
  assert.ok((await page.locator('.row').count()) > 1)
  await page.waitForTimeout(800)
  await shot('step')
  step('STEP')

  // An odd size asks for the unit. This is the joint, drawn in inches.
  const b = readFileSync(lamp('joint.stl'))
  for (let i = 84; i < b.length; i += 50) for (let k = 3; k < 12; k++) b.writeFloatLE(b.readFloatLE(i + k * 4) / 25.4, i + k * 4)
  const inch = path.join(tmp, 'joint.stl')
  writeFileSync(inch, b)
  await newProject('Small joint')
  await press('Add 3D files')
  await choose('Choose files', inch)
  await press('Add 1 file')
  await page.getByText('Which size is right?').waitFor()
  await page.getByLabel(/in inches/).check()
  await shot('unit')
  await press('Use this size')
  await page.getByText('1 part added').waitFor()
  step('units')

  // A project without 3D files, and settings.
  await newProject('Garden gate')
  await page.getByLabel('Next step, in your own words').fill('Buy hinges')
  await press('Save')
  await page.goto(url)
  await page.locator('.say', { hasText: 'Buy hinges' }).waitFor()
  await page.goto(`${url}/settings`)
  await press('Light')
  await shot('settings')
  await page.goto(url)
  await shot('home-light')
  step('no 3D files, settings')

  // A phone: nothing may stick out sideways, and buttons must be large enough.
  for (const [w, h] of [[412, 915], [360, 640]]) {
    await page.setViewportSize({ width: w, height: h })
    for (const p of ['/', '/settings', '/project/3']) {
      await page.goto(url + p)
      await page.locator('h1').first().waitFor()
      if (p.includes('project')) await page.locator('.detail').waitFor()
      await page.waitForTimeout(500)
      const bad = await page.evaluate(() => {
        const out = document.documentElement.scrollWidth > innerWidth ? ['page too wide'] : []
        for (const e of document.querySelectorAll('button, .btn, select, input:not([type=checkbox]):not([type=radio])')) {
          const r = e.getBoundingClientRect()
          if (r.width && r.height < 43.5) out.push(`${e.textContent} ${r.height}`)
        }
        return out
      })
      assert.deepEqual(bad, [], p)
      await shot(`phone-${w}${p.replaceAll('/', '-')}`)
    }
  }
  step('phone')

  assert.deepEqual(trouble, [])
  console.log('all good')
} catch (e) {
  await shot('failed')
  console.log(log, trouble)
  console.error(e)
  process.exitCode = 1
} finally {
  await browser.close()
  server.kill()
}
