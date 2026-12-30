import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID as key } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium } from 'playwright'
import * as Y from 'yjs'
import { login } from './pi-session.mjs'
import { openDocument } from './open-document.mjs'
import { readDoc } from './read-doc.mjs'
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
const sync = (page) => page.getByTestId('sync-status')
const content = (page) => page.locator('article .cm-content').first()
async function typeAt(page, value, where = 'End') {
  await content(page).click()
  await page.keyboard.press('Control+' + where)
  await page.keyboard.insertText(value)
  await waitUntil(async () => (await readDoc(page)).includes(value), 'typing ' + value)
}
test(
  'portable desktop, offline cold starts, two writers and durable convergence',
  { skip: process.platform !== 'win32', timeout: 210000 },
  async (t) => {
    const dir = await mkdtemp(join(tmpdir(), 'orbit-desktop-'))
    process.env.ORBIT_UPLOADS = join(dir, 'files')
    const profile = join(dir, 'profile')
    const f = await fixture()
    const gate = await network(f)
    const errors = []
    let client, web, d, peer
    // Optional upgrade rehearsal. Seed the isolated profile and write an offline
    // draft with the previous build. Start the new build while still disconnected.
    const previous = process.env.ORBIT_PREVIOUS_DESKTOP_EXE
      ? resolve(process.env.ORBIT_PREVIOUS_DESKTOP_EXE)
      : undefined
    async function start(program) {
      client = await launchDesktop(gate.origin, profile, errors, program)
      d = client.page
    }
    async function stop() {
      await client.stop()
      client = undefined
      await delay(350)
    }
    t.after(async () => {
      if (client) {
        if (!d.isClosed()) {
          console.log(
            'Last view:',
            new URL(d.url()).pathname,
            (
              await d
                .locator('body')
                .innerText()
                .catch(() => '-')
            ).slice(0, 200),
          )
        }
        await stop()
      }
      if (errors.length) console.log('UI errors', errors.slice(0, 5))
      await web?.close()
      gate.close()
      await f.cleanup()
      await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 })
    })
    const owner = { name: 'reviewer', password: key() },
      author = { name: 'editor', password: key() }
    const a = await login(f, owner, 'register')
    const b = await login(f, author, 'register')
    const project = (await a('/projects', { name: '星河研究组' })).id
    const root = '/projects/' + project
    await b('/projects/join', { code: (await a(root + '/invites', {})).code })
    await a(root + '/tasks', { key: key(), title: '核对蓝图' })
    const resource = (await a(root + '/board')).resources.find((r) => r.kind === 'doc')
    async function snapshot() {
      const {
        rows: [row],
      } = await f.db.query('SELECT snapshot,revision FROM resources WHERE id=$1', [resource.id])
      const doc = new Y.Doc()
      try {
        if (row.snapshot) Y.applyUpdate(doc, row.snapshot)
        return { text: doc.getText('source').toString(), revision: row.revision }
      } finally {
        doc.destroy()
      }
    }

    web = await chromium.launch({ channel: process.env.ORBIT_BROWSER || 'chrome' })
    peer = await web.newPage({ locale: 'zh-CN', viewport: { width: 1280, height: 800 } })
    peer.setDefaultTimeout(10000)
    peer.on('pageerror', (e) => errors.push(e.message))
    await peer.goto(f.address)
    await signIn(peer, owner)
    await openProjectView(peer, project, 'doc')
    await content(peer).waitFor()
    await typeAt(peer, '共同段落')
    await waitUntil(async () => (await snapshot()).text === '共同段落', 'initial baseline')

    await start(previous)
    await signIn(d, author)
    await sync(d).waitFor()
    // Some older clients predate the project actions menu.
    if (previous) await d.locator('.project-card button.entry').click()
    else await openProjectView(d, project, 'board')
    await d.getByText('核对蓝图', { exact: true }).first().waitFor()
    await openDocument(d)
    await waitUntil(async () => (await readDoc(d)) === '共同段落', 'desktop seed')
    await d.locator('.sync.success').first().waitFor()
    console.log('Desktop and Web opened the same project and Yjs room')
    gate.cut()
    await waitUntil(
      async () => (await sync(d).getAttribute('aria-label'))?.includes('离线'),
      'disconnect',
    )
    await stop()

    await start(previous)
    // Older clients may reopen the last document instead of the directory.
    if (previous) await d.locator('.home,.shell').first().waitFor()
    if (!previous || (await d.locator('.home').isVisible())) await resumeProject(d, project, 'doc')
    await content(d).waitFor()
    assert.equal(await readDoc(d), '共同段落')
    assert.match(await sync(d).getAttribute('aria-label'), /离线/)
    await typeAt(d, '，来自本机')
    await d.getByText('已存本机 · 待同步', { exact: true }).first().waitFor()
    await sync(d).click()
    await d.getByRole('dialog', { name: '同步与离线' }).waitFor()
    await d.keyboard.press('Escape')
    await stop()
    assert.equal((await snapshot()).text, '共同段落')
    await typeAt(peer, '网页更新，', 'Home')
    await waitUntil(async () => (await snapshot()).text === '网页更新，共同段落', 'concurrent web write')
    console.log('Disconnected cold start, local edit, exit, concurrent Web edit succeeded')

    await start()
    await resumeProject(d, project, 'doc')
    await content(d).waitFor()
    assert.equal(await readDoc(d), '共同段落，来自本机')
    if (previous) console.log('New build recovered the previous desktop’s pending edit offline')
    const requested = []
    d.on('request', (req) => {
      if (req.url().includes('/search?')) requested.push(req.url())
    })
    await d.keyboard.press('Control+k')
    const search = d.getByRole('combobox', { name: '搜索与命令' })
    await d.getByText('本机搜索', { exact: true }).waitFor()
    await search.fill('核对蓝图')
    await d.getByRole('option').filter({ hasText: '核对蓝图' }).waitFor()
    await search.fill('来自本机')
    await d.getByRole('option').filter({ hasText: '共同段落，来自本机' }).waitFor()
    await search.press('Enter')
    await d.getByRole('dialog', { name: '搜索与命令' }).waitFor({ state: 'hidden' })
    assert.deepEqual(requested, [], 'offline queries must stay on this machine')
    gate.restore()
    await sync(d).click()
    await button(d, '重新连接').click()
    await d.keyboard.press('Escape')
    const merged = '网页更新，共同段落，来自本机'
    await waitUntil(
      async () => (await readDoc(d)) === merged && (await readDoc(peer)) === merged,
      'both editors to merge',
    )
    await waitUntil(async () => (await snapshot()).text === merged, 'merged snapshot')
    await waitUntil(
      async () => (await sync(d).getAttribute('aria-label'))?.includes('已同步'),
      'empty outbox',
    )
    const before = await snapshot()
    await stop()
    await start()
    await resumeProject(d, project, 'doc')
    await content(d).waitFor()
    await d.locator('.sync.success').first().waitFor()
    await delay(1000)
    assert.deepEqual(await snapshot(), before, 'second reconnect must not write another revision')
    assert.equal(await readDoc(d), merged)
    assert.deepEqual(errors, [])
    console.log('Second restart converged both editors without another database revision')
  },
)
