import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { login } from './pi-session.mjs'
import { readDoc } from './read-doc.mjs'
import { openDocument } from './open-document.mjs'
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

// Local fixture only. The test client is always started with its own temporary
// WebView2 profile, origin and independent loopback network switch.
async function cacheKeys(page) {
  return page.evaluate(async () => {
    const db = await new Promise((resolve) => {
      const open = indexedDB.open('orbit-desktop')
      open.onsuccess = () => resolve(open.result)
    })
    try {
      const rows = await Promise.all(
        [...db.objectStoreNames]
          .filter((s) => s !== 'session')
          .map(
            (s) =>
              new Promise((resolve, reject) => {
                const r = db.transaction(s).objectStore(s).getAllKeys()
                r.onsuccess = () => resolve([s, r.result])
                r.onerror = () => reject(r.error)
              }),
          ),
      )
      return Object.fromEntries(rows)
    } finally {
      db.close()
    }
  })
}
test(
  'Windows isolates delayed downloads, deletion, restoration, expiry and account changes',
  { skip: process.platform !== 'win32', timeout: 180000 },
  async (t) => {
    const dir = await mkdtemp(join(tmpdir(), 'orbit-recovery-'))
    process.env.ORBIT_UPLOADS = join(dir, 'files')
    const f = await fixture()
    const gate = await network(f)
    const errors = []
    let client, page
    const start = async () => {
      client = await launchDesktop(gate.origin, join(dir, 'profile'), errors)
      page = client.page
    }
    const stop = async () => {
      await client.stop()
      client = undefined
      await delay(300)
    }
    const click = (name) => button(page, name).click()
    const status = (label) =>
      waitUntil(
        async () => (await page.getByTestId('sync-status').getAttribute('aria-label'))?.includes(label),
        'sync status ' + label,
      )
    const reconnect = async () => {
      await page.getByTestId('sync-status').click()
      gate.restore()
      await click('重新连接')
      await page.keyboard.press('Escape')
    }
    const account = { name: 'local_person', password: randomUUID() }
    const other = { name: 'other_person', password: randomUUID() }
    const a = await login(f, { name: 'owner_cloud', password: randomUUID() }, 'register')
    const b = await login(f, account, 'register')
    await login(f, other, 'register')
    const title = '迭代计划'
    const name = '工作底稿'
    const project = (await a('/projects', { name: title })).id
    const path = '/projects/' + project
    const { code } = await a(path + '/invites', {})
    await b('/projects/join', { code })
    const doc = await a(path + '/resources', { kind: 'doc', name, key: randomUUID() })
    const board = await a(path + '/board')
    const original = board.resources.find((r) => r.id === doc.id)
    const stale = (await b('/me')).projects.find((row) => row.id === project)
    const remove = async () =>
      a(path + '/trash', { version: (await a(path + '/board')).project.version, name: title })
    const delivery = Promise.withResolvers()
    const downloaded = Promise.withResolvers()
    t.after(async () => {
      delivery.resolve()
      try {
        if (client) await stop()
      } finally {
        gate.close()
        await f.cleanup()
        await rm(dir, { recursive: true, force: true, maxRetries: 12, retryDelay: 200 })
      }
    })

    await start()
    await page.route('**/resources/' + doc.id + '/snapshot', async (route) => {
      const response = await route.fetch()
      downloaded.resolve()
      await delivery.promise
      await route.fulfill({ response }).catch(() => {})
    })
    await signIn(page, account)
    await openProjectView(page, project, 'board')
    await Promise.race([
      downloaded.promise,
      delay(12000, undefined, { ref: false }).then(() => {
        throw Error('snapshot did not start')
      }),
    ])
    await openDocument(page, name)
    await page.locator('.sync.success').first().waitFor()
    gate.cut()
    await status('离线')
    await page.locator('article .cm-content').first().click()
    await page.keyboard.insertText('正在制作的草案')
    await page.getByText('已存本机 · 待同步', { exact: true }).first().waitFor()
    await click('任务看板')
    await page.locator('.board').waitFor()
    delivery.resolve()
    await status('1 项待处理')
    await stop()
    await start()
    await status('离线')
    await resumeProject(page, project, 'board')
    await openDocument(page, name)
    await waitUntil(
      async () => (await readDoc(page)).includes('正在制作的草案'),
      'late snapshot cannot erase new edits',
    )
    await click('任务看板')
    const deleted = await remove()
    await a('/project-trash/' + project + '/restore', { version: deleted.version })
    const restored = (await b('/me')).projects.find((row) => row.id === project)
    assert.ok(restored.access_epoch > stale.access_epoch && restored.epoch > stale.epoch)
    await reconnect()
    await waitUntil(async () => {
      const stores = await cacheKeys(page)
      const old = '/' + stale.publicId + '/' + stale.access_epoch + '/'
      return (
        !Object.values(stores)
          .flat()
          .some((s) => s.includes(old)) && stores.copies.length === 1
      )
    }, 'old local generations are removed')
    await openDocument(page, name)
    await page.locator('.sync.success').first().waitFor()
    assert.equal((await readDoc(page)).includes('正在制作的草案'), false)
    assert.equal(
      (await a(path + '/board')).resources.find((r) => r.id === doc.id).revision,
      original.revision,
    )
    await remove()
    await projectDirectory(page)
    await waitUntil(
      async () => Object.values(await cacheKeys(page)).flat().length === 0,
      'online project revocation',
    )
    gate.cut()
    await stop()
    await start()
    await status('离线')
    await projectDirectory(page)
    assert.equal(await page.locator('.project-card').count(), 0)
    assert.equal(await page.getByText(title).count(), 0)
    assert.equal(await button(page, '项目回收站').isDisabled(), true)
    await page.evaluate(async () => {
      const db = await new Promise((resolve) => {
        const open = indexedDB.open('orbit-desktop')
        open.onsuccess = () => resolve(open.result)
      })
      await new Promise((resolve, reject) => {
        const tx = db.transaction('session', 'readwrite')
        const store = tx.objectStore('session')
        const get = store.get('current')
        get.onsuccess = () => store.put({ ...get.result, until: Date.now() - 10000 }, 'current')
        tx.oncomplete = () => resolve()
        tx.onabort = () => reject(tx.error)
      })
      db.close()
    })
    await stop()
    await start()
    await page.getByLabel('用户名', { exact: true }).waitFor()
    assert.equal(await page.locator('.home,.shell').count(), 0)
    gate.restore()
    await signIn(page, other)
    await projectDirectory(page)
    assert.equal(await page.locator('.project-card').count(), 0)
    assert.equal(await page.getByText(title).count(), 0)
    assert.equal((await cacheKeys(page)).outbox.length, 0)
    await stop()
    assert.deepEqual(errors, [])
  },
)
