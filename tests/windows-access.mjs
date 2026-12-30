import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'
import * as Y from 'yjs'
import { login, room } from './pi-session.mjs'
import { openDocument } from './open-document.mjs'
import { readDoc } from './read-doc.mjs'
import {
  button,
  launchDesktop,
  network,
  openProjectView,
  projectDirectory,
  resumeProject,
  signIn,
  waitUntil,
} from './windows-session.mjs'

process.env.PI_MODE = 'off'
const { fixture } = await import('./fixture.mjs')

async function remaining(page) {
  return page.evaluate(async () => {
    const count = async (name) => {
      const db = await new Promise((resolve) => {
        const r = indexedDB.open(name)
        r.onsuccess = () => resolve(r.result)
      })
      const counts = await Promise.all(
        [...db.objectStoreNames]
          .filter((s) => s !== 'session')
          .map(
            (s) =>
              new Promise((resolve) => {
                const r = db.transaction(s).objectStore(s).count()
                r.onsuccess = () => resolve(r.result)
              }),
          ),
      )
      db.close()
      return counts.reduce((a, b) => a + b, 0)
    }
    return (await count('orbit-desktop')) + (await count('orbit-upload-queue'))
  })
}

test(
  'Windows validates membership before replay, preserves archive conflicts, and purges revoked data',
  { skip: process.platform !== 'win32', timeout: 220000 },
  async (t) => {
    const dir = await mkdtemp(join(tmpdir(), 'orbit-access-'))
    process.env.ORBIT_UPLOADS = join(dir, 'files')
    const f = await fixture()
    const gate = await network(f)
    const errors = []
    const owner = { name: 'workspace_owner', password: randomUUID() }
    const member = { name: 'workspace_writer', password: randomUUID() }
    let client, page
    const sync = () => page.getByTestId('sync-status')
    const click = (label) => button(page, label).click()
    const status = (label) =>
      waitUntil(
        async () => (await sync().getAttribute('aria-label'))?.includes(label),
        'connection to show ' + label,
      )
    async function start() {
      client = await launchDesktop(gate.origin, join(dir, 'profile'), errors)
      page = client.page
      const session = await page.context().browser().newBrowserCDPSession()
      await session.send('Browser.setDownloadBehavior', {
        behavior: 'allow',
        downloadPath: dir,
        eventsEnabled: true,
      })
    }
    async function stop() {
      await client.stop()
      client = undefined
      await delay(330)
    }
    async function disconnect() {
      gate.cut()
      await status('离线')
    }
    async function restore() {
      await sync().click()
      gate.restore()
      await click('重新连接')
      await page.keyboard.press('Escape')
      await waitUntil(async () => !(await sync().getAttribute('aria-label'))?.includes('离线'), 'online')
    }
    async function edit(suffix) {
      await page.locator('article .cm-content').first().click()
      await page.keyboard.press('Control+End')
      await page.keyboard.insertText(suffix)
      await page.getByText('已存本机 · 待同步', { exact: true }).first().waitFor()
      await waitUntil(async () => (await readDoc(page)).endsWith(suffix), 'local edit')
    }
    async function exportFile(label, name) {
      const received = page.waitForEvent('download')
      await click(label)
      const download = await received
      assert.equal(download.suggestedFilename(), name)
      assert.equal(await download.failure(), null)
      return readFile(join(dir, name), 'utf8')
    }
    t.after(async () => {
      try {
        if (client) {
          if (!page.isClosed()) {
            console.log(
              (
                await page
                  .locator('body')
                  .innerText()
                  .catch(() => '')
              ).slice(-320),
            )
          }
          await stop()
        }
      } finally {
        if (errors.length) console.log('UI errors', errors.slice(0, 5))
        gate.close()
        await f.cleanup()
        await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 })
      }
    })

    const a = await login(f, owner, 'register')
    const b = await login(f, member, 'register')
    const memberId = (await b('/me')).user.id
    const name = '编辑与归档'
    const p = (await a('/projects', { name })).id
    const root = '/projects/' + p
    const joinProject = async () =>
      b('/projects/join', { code: (await a(root + '/invites', { recipient: memberId })).code })
    await b('/projects/join', { code: (await a(root + '/invites', {})).code })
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
    async function peerEdit(text) {
      const editor = await room(f, a, p, resource.id)
      try {
        editor.doc.getText('source').insert(0, text)
        await editor.sync()
        await waitUntil(async () => (await snapshot()).text.startsWith(text), 'concurrent write')
      } finally {
        await editor.close()
      }
    }
    await peerEdit('初稿')
    await start()
    await signIn(page, member)
    await openProjectView(page, p, 'board')
    await openDocument(page)
    await page.locator('.sync.success').first().waitFor()
    assert.equal(await readDoc(page), '初稿')
    await waitUntil(
      () => page.evaluate(() => navigator.storage.persisted()),
      'WebView2 persistent storage',
    )

    await disconnect()
    await edit('，本机修改')
    await click('任务看板')
    await page.locator('.board').waitFor()
    await stop()
    await peerEdit('云端，')
    await start()
    await projectDirectory(page)
    await status('离线')
    await status('1 项待处理')
    await restore()
    const expected = '云端，初稿，本机修改'
    await waitUntil(async () => (await snapshot()).text === expected, 'background replay')
    await status('已同步')
    const before = await snapshot()
    // Require the replay to finish while the editor and its project are closed.
    await resumeProject(page, p, 'board')
    await openDocument(page)
    await waitUntil(async () => (await readDoc(page)) === expected, 'background merge')
    console.log('Inactive documents replayed after restart and merged with a concurrent writer')

    await disconnect()
    await edit('，归档冲突')
    await click('共享文件')
    const uploadName = '离线模型.step'
    const upload = () =>
      page.getByLabel('上传共享文件').setInputFiles({
        name: uploadName,
        mimeType: 'application/octet-stream',
        buffer: Buffer.from('离线图纸'),
      })
    await upload()
    await page.getByText('待联网上传 · 1 项').waitFor()
    await status('2 项待处理')
    await stop()
    const version = (await a(root + '/board')).project.version
    const archived = await a(root + '/archive', { version })
    await start()
    await projectDirectory(page)
    await status('离线')
    await restore()
    await status('需处理')
    await sync().click()
    await page
      .getByText(/项目归档状态已变化/)
      .first()
      .waitFor()
    assert.equal(await exportFile('导出', resource.name + '-离线副本.md'), expected + '，归档冲突')
    assert.equal(await exportFile('另存文件', uploadName), '离线图纸')
    await page.keyboard.press('Escape')
    await stop()
    await a(root + '/restore', { version: archived.version })
    await start()
    await projectDirectory(page)
    await status('需处理')
    await status('2 项待处理')
    await sync().click()
    await click('移除本机修改')
    await page.getByRole('dialog', { name: '移除本机修改？' }).getByText('移除', { exact: true }).click()
    await click('移除待上传文件')
    await page
      .getByRole('dialog', { name: '移除待上传文件？' })
      .getByText('移除', { exact: true })
      .click()
    await page.keyboard.press('Escape')
    await status('已同步')
    assert.deepEqual(
      await snapshot(),
      before,
      'old changes must never write into the restored generation',
    )
    assert.equal((await a(root + '/files')).entries.length, 0)
    console.log('Archive and restore preserved both drafts for offline recovery without publishing')

    await resumeProject(page, p, 'files')
    await click('任务看板')
    await openDocument(page)
    await page.locator('.sync.success').first().waitFor()
    await disconnect()
    await edit('，撤销后不得提交')
    await click('共享文件')
    await upload()
    await status('2 项待处理')
    assert.ok((await remaining(page)) > 0)
    const plan = await a(root + '/members/' + memberId + '/handoff')
    await a(root + '/members/' + memberId + '/remove', {
      version: plan.target.version,
      projectVersion: plan.projectVersion,
      tasks: [],
    })
    await restore()
    await projectDirectory(page)
    await waitUntil(async () => (await remaining(page)) === 0, 'revoked cache and upload removal')
    assert.equal(await page.locator('.project-card').count(), 0)
    assert.equal(await page.getByText(name).count(), 0)
    await stop()
    gate.cut()
    await start()
    await status('离线')
    await projectDirectory(page)
    assert.equal(await page.locator('.project-card').count(), 0)
    assert.equal(await page.getByText(name).count(), 0)
    await joinProject()
    await restore()
    await openProjectView(page, p, 'board')
    await openDocument(page)
    await page.locator('.sync.success').first().waitFor()
    assert.equal(await readDoc(page), expected)
    assert.deepEqual(await snapshot(), before)
    assert.equal((await a(root + '/files')).entries.length, 0)
    assert.deepEqual(errors, [])
    console.log('Revoked membership was purged and could not resubmit after reinvitation')
  },
)
