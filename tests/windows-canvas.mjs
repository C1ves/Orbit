import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium } from 'playwright'
import * as Y from 'yjs'
import { login } from './pi-session.mjs'
import {
  button,
  launchDesktop,
  network,
  openProjectView,
  resumeProject,
  signIn,
  waitUntil,
} from './windows-session.mjs'

process.env.PI_MODE = 'off'
const { fixture } = await import('./fixture.mjs')

const surface = (page) => page.locator('.surface[data-ready=true]')
const field = (page) => page.getByLabel('白板文字', { exact: true })
const saved = (page) => page.locator('.sync.success').first().waitFor()

// Use the visible camera to hit a note by its world position. The browser
// and the native window can have different aspect ratios and Windows scaling.
async function point(page, x, y) {
  await surface(page).press('Escape')
  await button(page, '适应画布').click()
  return page.locator('.dom-layer').evaluate(
    (layer, [x, y]) => {
      const p = new DOMPoint(x, y).matrixTransform(new DOMMatrix(getComputedStyle(layer).transform))
      return { x: p.x, y: p.y }
    },
    [x, y],
  )
}

async function add(page, position, text) {
  await button(page, '便签').click()
  await surface(page).click({ position })
  await field(page).fill(text)
  await field(page).press('Control+Enter')
}

async function select(page, note) {
  const position = await point(page, note.at.x + note.w / 2, note.at.y + note.h / 2)
  await surface(page).click({ position })
}

async function inspect(page, note, replacement) {
  await select(page, note)
  if (!(await field(page).isVisible())) await button(page, '编辑文字').click()
  assert.equal(await field(page).inputValue(), note.text)
  if (replacement !== undefined) await field(page).fill(replacement)
  await field(page).press('Control+Enter')
}

async function checkView(page, shapes) {
  for (const shape of Object.values(shapes)) await inspect(page, shape)
  await surface(page).press('Escape')
}

const find = (shapes, text) => Object.entries(shapes).find(([, item]) => item.text === text)

test(
  'Windows whiteboard survives offline restarts and merges a peer edit exactly once',
  {
    skip: process.platform !== 'win32',
    timeout: 210000,
  },
  async (t) => {
    const dir = await mkdtemp(join(tmpdir(), 'orbit-canvas-'))
    process.env.ORBIT_UPLOADS = join(dir, 'files')
    const errors = []
    let web, client, desktop, gate, f
    async function start() {
      client = await launchDesktop(gate.origin, join(dir, 'profile'), errors)
      desktop = client.page
    }
    async function stop() {
      await client.stop()
      client = undefined
      await delay(350)
    }
    t.after(async () => {
      try {
        if (client) await stop()
      } finally {
        if (errors.length) console.log('UI errors', errors.slice(0, 5))
        gate?.close()
        await web?.close()
        await f?.cleanup()
        await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 })
      }
    })
    f = await fixture()
    gate = await network(f)
    const owner = { name: 'canvas_owner', password: randomUUID() }
    const writer = { name: 'canvas_writer', password: randomUUID() }
    const a = await login(f, owner, 'register')
    const b = await login(f, writer, 'register')
    const project = (await a('/projects', { name: '游园路线' })).id
    const root = '/projects/' + project
    await b('/projects/join', { code: (await a(root + '/invites', {})).code })
    const resource = (await a(root + '/board')).resources.find((r) => r.kind === 'canvas')

    async function snapshot() {
      const {
        rows: [row],
      } = await f.db.query('SELECT snapshot,revision FROM resources WHERE id=$1', [resource.id])
      const doc = new Y.Doc()
      try {
        if (row.snapshot) Y.applyUpdate(doc, row.snapshot)
        return { revision: row.revision, shapes: doc.getMap('shapes').toJSON() }
      } finally {
        doc.destroy()
      }
    }
    async function persisted(check, label) {
      let state
      await waitUntil(async () => {
        state = await snapshot()
        return check(state.shapes)
      }, label)
      return state
    }
    const sync = () => desktop.getByTestId('sync-status')
    const status = (label) =>
      waitUntil(async () => (await sync().getAttribute('aria-label'))?.includes(label), label)
    const pull = () =>
      desktop.waitForResponse((r) => r.ok() && new URL(r.url()).pathname === '/api' + root + '/sync')
    async function disconnect() {
      gate.cut()
      await status('离线')
    }
    async function reconnect() {
      await sync().click()
      const dialog = desktop.getByRole('dialog', { name: '同步与离线' })
      await button(dialog, '重新连接').waitFor()
      // The periodic health check can restore connectivity between the two clicks.
      const resume = dialog.getByRole('button', { name: /^(重新连接|立即同步)$/ })
      gate.restore()
      const [response] = await Promise.all([pull(), resume.click()])
      await desktop.keyboard.press('Escape')
      const requested = new URL(response.url()).searchParams.get('cursor')
      const delta = await response.json()
      assert.ok(requested, 'the desktop resumed from its saved project cursor')
      assert.equal(delta.base, requested)
      assert.equal(delta.board, undefined, 'incremental sync must not replace the project')
      return delta
    }

    web = await chromium.launch({ channel: process.env.ORBIT_BROWSER || 'chrome' })
    const peer = await web.newPage({ locale: 'zh-CN', viewport: { width: 1376, height: 900 } })
    peer.setDefaultTimeout(12000)
    peer.on('pageerror', (e) => errors.push(e.message))
    await peer.goto(f.address)
    await signIn(peer, owner)
    await openProjectView(peer, project, 'canvas')
    await surface(peer).waitFor()
    await add(peer, { x: 180, y: 142 }, '物料清单')
    await add(peer, { x: 480, y: 142 }, '作废路线')
    const initial = await persisted(
      (items) => find(items, '物料清单') && find(items, '作废路线'),
      'baseline notes',
    )
    const [id, shared] = find(initial.shapes, '物料清单')
    const [obsolete, old] = find(initial.shapes, '作废路线')

    await start()
    const [first] = await Promise.all([
      pull(),
      signIn(desktop, writer).then(() => openProjectView(desktop, project, 'canvas')),
    ])
    const full = await first.json()
    assert.ok(full.cursor && full.board.resources.some((r) => r.id === resource.id))
    await surface(desktop).waitFor()
    await saved(desktop)
    await checkView(desktop, initial.shapes)
    await status('已同步')
    await disconnect()
    await stop()

    await start()
    await resumeProject(desktop, project, 'canvas')
    await surface(desktop).waitFor()
    await status('离线')
    await checkView(desktop, initial.shapes)
    const localText = '物料清单 · 本机补充'
    const webText = '网页修订 · 物料清单'
    const combined = '网页修订 · 物料清单 · 本机补充'
    await Promise.all([inspect(desktop, shared, localText), inspect(peer, shared, webText)])
    await add(desktop, await point(desktop, shared.at.x, shared.at.y + shared.h + 28), '本机签到点')
    await desktop.getByText('已存本机 · 待同步', { exact: true }).first().waitFor()
    await status('1 项待处理')
    await add(peer, await point(peer, old.at.x, old.at.y + old.h + 28), '网页集合点')
    await select(peer, old)
    await button(peer, '删除图形').click()
    const remote = await persisted(
      (items) => items[id]?.text === webText && !items[obsolete] && find(items, '网页集合点'),
      'web edits while the desktop is disconnected',
    )
    assert.equal(Object.keys(remote.shapes).length, 2)
    await stop()

    await start()
    await resumeProject(desktop, project, 'canvas')
    await surface(desktop).waitFor()
    await status('离线')
    await status('1 项待处理')
    // The real offline export reads the durable outbox, independently of canvas rendering.
    const session = await desktop.context().browser().newBrowserCDPSession()
    await session.send('Browser.setDownloadBehavior', {
      behavior: 'allow',
      downloadPath: dir,
      eventsEnabled: true,
    })
    await sync().click()
    const [download] = await Promise.all([
      desktop.waitForEvent('download'),
      button(desktop, '导出').click(),
    ])
    const filename = resource.name + '-离线副本.json'
    assert.equal(download.suggestedFilename(), filename)
    assert.equal(await download.failure(), null)
    const local = JSON.parse(await readFile(join(dir, filename), 'utf8'))
    await desktop.keyboard.press('Escape')
    assert.equal(Object.keys(local).length, 3)
    assert.equal(local[id].text, localText)
    assert.deepEqual(local[obsolete], old)
    const [created, note] = find(local, '本机签到点')
    await checkView(desktop, local)
    assert.deepEqual(await snapshot(), remote, 'offline work is still local')
    await desktop.keyboard.press('Control+k')
    const query = desktop.getByRole('combobox', { name: '搜索与命令' })
    await query.fill('本机签到点')
    await desktop.getByRole('option').filter({ hasText: '本机签到点' }).waitFor()
    await query.press('Escape')
    await desktop.getByRole('dialog', { name: '搜索与命令' }).waitFor({ state: 'hidden' })

    const delta = await reconnect()
    assert.equal(delta.base, full.cursor)
    assert.ok(delta.resources.put.some((r) => r.id === resource.id && r.revision >= remote.revision))
    const expected = { ...remote.shapes, [id]: { ...shared, text: combined }, [created]: note }
    const merged = await persisted(
      (items) => items[id]?.text === combined && items[created],
      'merged Yjs notes',
    )
    assert.equal(Object.keys(merged.shapes).length, 3)
    assert.deepEqual(merged.shapes, expected)
    assert.equal(merged.revision, remote.revision + 1, 'one replay for all offline changes')
    await saved(desktop)
    await status('已同步')
    await Promise.all([checkView(desktop, expected), checkView(peer, expected)])

    // A resource rename is delivered by the project cursor, not by the live
    // Yjs room. Require the native resource picker to apply that delta.
    await disconnect()
    const title = '游园路线修订稿'
    const named = (page) => page.locator('.resource-picker').getByText(title, { exact: true })
    await button(peer, '重命名').click()
    const rename = peer.getByRole('dialog', { name: '重命名白板' })
    await rename.getByLabel('名称', { exact: true }).fill(title)
    await button(rename, '保存').click()
    await named(peer).waitFor()
    assert.equal(await named(desktop).count(), 0)
    const renamed = await reconnect()
    assert.deepEqual(
      renamed.resources.put.map(({ id, name, revision }) => [id, name, revision]),
      [[resource.id, title, merged.revision]],
    )
    await named(desktop).waitFor()
    await saved(desktop)
    await status('已同步')
    await disconnect()
    const unchanged = await reconnect()
    assert.deepEqual(unchanged, { base: renamed.cursor, cursor: renamed.cursor })
    await saved(desktop)
    await status('已同步')
    await stop()
    await start()
    await resumeProject(desktop, project, 'canvas')
    await surface(desktop).waitFor()
    await named(desktop).waitFor()
    await saved(desktop)
    await status('已同步')
    await checkView(desktop, expected)
    await delay(1500) // Beyond the room's maximum snapshot debounce.
    assert.deepEqual(await snapshot(), merged, 'repeat reconnect and restart cannot replay the queue')
    await stop()
    assert.deepEqual(errors, [])
  },
)
