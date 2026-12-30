import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID as key } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve, join, dirname, basename } from 'node:path'
import { chromium } from 'playwright'
import { login } from './pi-session.mjs'
import { button, launchDesktop, network, signIn, waitUntil } from './windows-session.mjs'

process.env.PI_FORCE_OFF = '1'
const { fixture } = await import('./fixture.mjs')
const compose = (p) => p.locator('.dm-compose textarea:enabled')
const contact = (p, uid) => p.locator('[data-peer-id="' + uid + '"]')
const friend = (p, uid) => p.locator('[data-contact="' + uid + '"]')
const entry = (p, text) => p.locator('.dm-entry').filter({ hasText: text })
const section = (p, id) => p.locator('[data-section="' + id + '"]')
const send = async (p, text) => {
  await compose(p).fill(text)
  await button(p.locator('.dm-compose'), '发送').click()
  await entry(p, text).waitFor()
}
const sync = (p) => p.getByTestId('sync-status')
const offline = async (p) => {
  await waitUntil(
    async () => (await sync(p).getAttribute('aria-label'))?.includes('离线'),
    'offline desktop',
    30000,
  )
  await p
    .locator('.dm-entry,.dm-compose,[data-peer-id],[data-contact]')
    .first()
    .waitFor({ state: 'detached' })
}
const reconnect = async (p, gate) => {
  await sync(p).click()
  gate.restore()
  await button(p, '重新连接').click()
  await p.keyboard.press('Escape')
}

test(
  'Windows and Web share friend consent, messages and receipts without offline private copies',
  { skip: process.platform !== 'win32', timeout: 145000 },
  async (t) => {
    const base = resolve(tmpdir())
    const dir = await mkdtemp(join(base, 'orbit-friends-'))
    const profile = join(dir, 'profile')
    process.env.ORBIT_UPLOADS = join(dir, 'files')
    let f, gate, client, browser
    const errors = []
    t.after(async () => {
      try {
        await client?.stop()
      } finally {
        await browser?.close()
        gate?.close()
        await f?.cleanup()
        if (dirname(dir) === base && basename(dir).startsWith('orbit-friends-'))
          await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 })
      }
    })
    f = await fixture()
    gate = await network(f)
    browser = await chromium.launch({ channel: process.env.ORBIT_BROWSER || 'chrome' })
    const create = async (name) => {
      const credentials = { name, password: key() }
      const api = await login(f, credentials, 'register')
      const user = (await api('/me')).user
      const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1280, height: 770 } })
      page.setDefaultTimeout(12000)
      page.on('pageerror', (e) => errors.push(e.message))
      await page.goto(f.address)
      await signIn(page, credentials)
      return { api, id: user.id, page, credentials }
    }
    const peer = await create('fresh_peer'),
      self = await create('fresh_me')
    const person = peer.page,
      twin = self.page
    const launch = async () => {
      client = await launchDesktop(gate.origin, profile, errors)
      return client.page
    }
    const desktop = await launch()
    await signIn(desktop, self.credentials)
    for (const p of [desktop, person, twin]) {
      await p.locator('[data-section="projects"][aria-current="page"]').waitFor()
      assert.equal(await p.locator('.add-form,.my-handle,.direct-view').count(), 0)
    }
    await section(desktop, 'friends').click()
    await desktop.getByLabel('好友用户名', { exact: true }).fill(peer.credentials.name)
    await button(desktop, '发送申请').click()
    await section(person, 'friends').locator('b').filter({ hasText: /^1$/ }).waitFor()
    await section(person, 'friends').click()
    await button(person.locator('.incoming').filter({ hasText: self.credentials.name }), '接受').click()
    await friend(person, self.id).waitFor()
    await section(desktop, 'direct').click()
    await section(twin, 'direct').click()
    await contact(desktop, peer.id).waitFor()
    await contact(twin, peer.id).waitFor()
    await button(friend(person, self.id), '发私信').click()
    const first = '来自网页版的私信-' + key()
    await send(person, first)
    await Promise.all([desktop, twin].map((p) => contact(p, peer.id).locator('.direct-badge').waitFor()))
    await button(desktop.locator('.direct-view'), '隐藏消息预览').click()
    assert.ok(!(await desktop.locator('body').textContent()).includes(first))
    await contact(twin, peer.id).filter({ hasText: first }).waitFor()
    assert.equal((await self.api('/direct')).items[0].unread, 1)
    await twin.bringToFront()
    await contact(twin, peer.id).click()
    await entry(twin, first).waitFor()
    await contact(desktop, peer.id).locator('.direct-badge').waitFor({ state: 'detached' })
    await contact(desktop, peer.id).click()
    await entry(desktop, first).waitFor()
    const answer = '从 Windows 回复-' + key()
    await send(desktop, answer)
    await Promise.all([person, twin].map((p) => entry(p, answer).waitFor()))
    const draft = '未发送草稿-' + key()
    await compose(desktop).fill(draft)
    const privateText = [first, answer, draft]
    const assertPrivate = async (page) => {
      for (const needle of privateText)
        assert.ok(!(await page.locator('body').innerText()).includes(needle))
      const stored = await page.evaluate(async (values) => {
        const read = (req) =>
          new Promise((resolve, reject) => {
            req.onsuccess = () => resolve(req.result)
            req.onerror = () => reject(req.error)
          })
        const contains = (value) => values.some((v) => JSON.stringify(value).includes(v))
        if (contains(localStorage) || contains(sessionStorage)) return true
        const db = await read(indexedDB.open('orbit-desktop'))
        try {
          for (const name of Array.from(db.objectStoreNames)) {
            if (contains(await read(db.transaction(name).objectStore(name).getAll()))) return true
          }
          return false
        } finally {
          db.close()
        }
      }, privateText)
      assert.equal(stored, false, 'a private message should not appear in browser storage')
    }
    gate.cut()
    await offline(desktop)
    await assertPrivate(desktop)
    const missed = '离线期间的一条私信-' + key()
    await send(person, missed)
    await reconnect(desktop, gate)
    await entry(desktop, missed).waitFor()
    assert.equal(await entry(desktop, missed).count(), 1)
    assert.equal(await compose(desktop).inputValue(), '')
    await section(desktop, 'direct').click()
    await contact(desktop, peer.id).waitFor()
    await compose(desktop).waitFor({ state: 'detached' })
    await button(desktop.locator('.direct-view'), '显示消息预览').waitFor()
    assert.ok(!(await desktop.locator('body').textContent()).includes(missed))
    gate.cut()
    await offline(desktop)
    await client.stop()
    client = undefined
    const cold = await launch()
    await offline(cold)
    privateText.push(missed)
    await assertPrivate(cold)
    await section(cold, 'direct').click()
    await cold.getByText('连接网络后查看私信').waitFor()
    await assertPrivate(cold)
    await peer.api('/friends/' + self.id + '/block', {})
    await entry(twin, answer).waitFor({ state: 'detached' })
    await reconnect(cold, gate)
    await section(cold, 'friends').click()
    await cold.getByLabel('好友用户名', { exact: true }).waitFor()
    assert.equal(await cold.locator('[data-contact]').count(), 0)
    await section(cold, 'direct').click()
    await button(cold.locator('.direct-view'), '前往好友页').waitFor()
    assert.equal(await contact(cold, peer.id).count(), 0)
    await section(cold, 'projects').click()
    await cold.locator('[data-section="projects"][aria-current="page"]').waitFor()
    assert.equal(await cold.locator('.add-form,.my-handle,.direct-view').count(), 0)
    await assertPrivate(cold)
    assert.deepEqual(errors, [])
  },
)
