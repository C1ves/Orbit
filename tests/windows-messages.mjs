import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium } from 'playwright'
import { login } from './pi-session.mjs'
import {
  button,
  launchDesktop,
  network,
  projectDirectory,
  signIn,
  waitUntil,
} from './windows-session.mjs'

process.env.PI_MODE = 'off'
const { fixture } = await import('./fixture.mjs')
const field = (page) => page.getByLabel('消息内容', { exact: true })
const row = (page, id) => page.locator('[data-message-id="' + id + '"]')
const click = (page, label) => button(page, label).click()
const ids = (page) =>
  page.locator('[data-message-id]').evaluateAll((rows) => rows.map((r) => Number(r.dataset.messageId)))
const ready = (page) => waitUntil(() => field(page).isEnabled(), 'message composer')
const inboxTab = (page) => page.locator('.home [data-section="inbox"]')
const projectCenter = (page) => button(page.locator('.shell'), '消息中心')
async function openInbox(page) {
  await inboxTab(page).click()
  const panel = page.locator('.project-inbox')
  await panel.waitFor()
  assert.equal(await page.locator('.home .inbox-button, .inbox-window').count(), 0)
  return panel
}
async function send(page, body) {
  await field(page).fill(body)
  await click(page, '发送消息')
  const entry = page
    .locator('[data-message-id]')
    .filter({ has: page.locator('.body', { hasText: body }) })
  await entry.waitFor()
  return Number(await entry.getAttribute('data-message-id'))
}
async function action(page, id, command) {
  const item = row(page, id)
  await item.hover()
  await click(item, '更多消息操作')
  await click(page, command)
}
async function withdraw(page, id) {
  await action(page, id, '撤回消息')
  await click(page, '确认撤回')
  await row(page, id)
    .getByText(/撤回了一条消息/)
    .waitFor()
}
async function mention(page, panel, id) {
  await click(panel, '提到我')
  await panel.locator('[data-mention="' + id + '"]').click()
  await row(page, id).waitFor()
  const url = new URL(page.url())
  assert.match(url.pathname, /^\/p\/[^/]+\/discussion$/)
  assert.equal(url.searchParams.get('message'), String(id))
}
async function badge(control, count, mentions = 0) {
  const summary = count ? count + ' 条未读' + (mentions ? '，' + mentions + ' 条提到我' : '') : null
  await waitUntil(
    async () => (await control.getAttribute('aria-description')) === summary,
    'unread count ' + count + ', mentions ' + mentions,
  )
  const number = control.locator('b, .inbox-badge')
  if (count) assert.equal(await number.innerText(), String(count))
  else assert.equal(await number.count(), 0)
}

// This fixture has a single project. Check both the persisted membership
// list and its project-scoped copies, not just the currently visible DOM.
async function hasLocalProject(page) {
  return page.evaluate(async () => {
    const read = (r) =>
      new Promise((resolve, reject) => {
        r.onsuccess = () => resolve(r.result)
        r.onerror = () => reject(r.error)
      })
    const db = await read(indexedDB.open('orbit-desktop'))
    try {
      const tx = db.transaction([...db.objectStoreNames])
      const data = await Promise.all(
        [...db.objectStoreNames].map(async (name) => {
          const store = tx.objectStore(name)
          if (name === 'session') return (await read(store.get('current')))?.identity.projects.length
          return read(store.count())
        }),
      )
      return data.some(Boolean)
    } finally {
      db.close()
    }
  })
}

test(
  'Windows and Web reconcile discussion edits, replies, withdrawals, receipts and revoked access',
  { skip: process.platform !== 'win32', timeout: 180000 },
  async (t) => {
    // Leave room for WebView2's per-origin IndexedDB paths in deep checkouts.
    const base = resolve(tmpdir())
    const dir = await mkdtemp(join(base, 'orbit-msg-'))
    process.env.ORBIT_UPLOADS = join(dir, 'files')
    const errors = []
    let f, gate, client, web
    t.after(async () => {
      try {
        await client?.stop()
      } finally {
        await web?.close()
        gate?.close()
        await f?.cleanup()
        if (dirname(dir) === base && basename(dir).startsWith('orbit-msg-'))
          await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 })
      }
    })
    f = await fixture()
    gate = await network(f)
    const owner = { name: 'discussion_owner', password: randomUUID() }
    const member = { name: 'discussion_member', password: randomUUID() }
    const a = await login(f, owner, 'register')
    const b = await login(f, member, 'register')
    const memberId = (await b('/me')).user.id
    const projectName = '联合校对小组'
    const project = (await a('/projects', { name: projectName })).id
    const path = '/projects/' + project
    const messages = path + '/messages'
    await b('/projects/join', { code: (await a(path + '/invites', {})).code })
    const seen = (id) =>
      waitUntil(
        async () =>
          (await b('/messages')).items.some(
            (s) => s.project === project && s.readThrough === id && s.unread === 0,
          ),
        'read receipt ' + id,
      )

    web = await chromium.launch({ channel: process.env.ORBIT_BROWSER || 'chrome' })
    async function browserUser(credentials) {
      const page = await web.newPage({ locale: 'zh-CN', viewport: { width: 1280, height: 800 } })
      page.setDefaultTimeout(12000)
      page.on('pageerror', (e) => errors.push(e.message.slice(0, 200)))
      await page.goto(f.address)
      await signIn(page, credentials)
      await inboxTab(page).waitFor()
      return page
    }
    const peer = await browserUser(owner)
    const twin = await browserUser(member)
    const profile = join(dir, 'profile')
    client = await launchDesktop(gate.origin, profile, errors)
    const desktop = client.page
    await signIn(desktop, member)
    for (const p of [peer, desktop]) {
      const panel = await openInbox(p)
      const room = panel.locator('.inbox-item[data-project="' + project + '"]')
      await room.waitFor()
      assert.equal(
        await panel.getByRole('switch', { name: 'Windows 系统通知' }).count(),
        p === desktop ? 1 : 0,
      )
      await room.click()
      await ready(p)
    }
    const sync = desktop.getByTestId('sync-status')
    async function offline() {
      await waitUntil(
        async () => (await sync.getAttribute('aria-label'))?.includes('离线'),
        'desktop disconnection',
        30000,
      )
      await desktop.getByRole('heading', { name: '当前离线' }).waitFor()
      assert.equal(await field(desktop).isDisabled(), true)
      assert.deepEqual(await ids(desktop), [])
    }
    async function reconnect() {
      await sync.click()
      gate.restore()
      await click(desktop, '重新连接')
      await desktop.keyboard.press('Escape')
      await ready(desktop)
    }

    // Independent WebView2 and Chrome sessions, including one browser signed
    // in as the desktop member but outside the conversation.
    const edited = await send(peer, '原定周三同步')
    await row(desktop, edited).waitFor()
    await action(desktop, edited, '回复')
    const reply = await send(desktop, '收到时间安排')
    await row(peer, reply).getByText('收到时间安排').waitFor()
    const withdrawn = await send(peer, '旧附件暂勿使用')
    const anchor = await send(peer, '保留这条上下文')
    await row(desktop, anchor).waitFor()
    await field(desktop).click()
    await seen(anchor)
    await badge(inboxTab(twin), 0)
    gate.cut()
    await offline()

    await action(peer, edited, '编辑消息')
    await field(peer).fill('改为周五同步')
    await click(peer, '保存修改')
    await row(peer, edited).getByText('已编辑').waitFor()
    await withdraw(peer, withdrawn)
    const tagged = await send(peer, '请复核 @discussion_member。')
    const transient = await send(peer, '临时口令请忽略')
    await withdraw(peer, transient)
    const last = await send(peer, '补充最终版本')
    await badge(inboxTab(twin), 2, 1)
    const deltas = []
    desktop.on('response', async (r) => {
      const url = new URL(r.url())
      if (r.ok() && url.pathname === '/api' + messages && url.searchParams.has('since')) {
        const result = await r.json().catch(() => null)
        if (result) deltas.push(result.items.map((m) => m.id))
      }
    })
    await reconnect()
    await row(desktop, last).waitFor()
    await row(desktop, reply).locator('.quote').getByText('改为周五同步').waitFor()
    await row(desktop, edited).getByText('已编辑').waitFor()
    for (const id of [withdrawn, transient])
      await row(desktop, id)
        .getByText(/撤回了一条消息/)
        .waitFor()
    assert.doesNotMatch(
      await desktop.locator('body').innerText(),
      /原定周三同步|旧附件暂勿使用|临时口令请忽略/,
    )
    assert.deepEqual(await ids(desktop), [edited, reply, withdrawn, anchor, tagged, transient, last])
    await waitUntil(
      () =>
        deltas.some(
          (ids) =>
            ids.includes(edited) && ids.includes(reply) && ids.includes(last) && !ids.includes(anchor),
        ),
      'resume changed rows and affected quotes only',
    )
    await desktop.getByRole('region', { name: '消息记录' }).press('End')
    await seen(last)
    await badge(inboxTab(twin), 0)

    // The server committed, but the response never reached the sender.
    // Retrying the preserved draft must reuse the same key after reconnect.
    const msg = '断线重发只显示一次'
    const sent = []
    let committed
    const url = gate.origin + '/api' + messages
    desktop.on('request', (r) => {
      if (r.url() === url && r.method() === 'POST') sent.push(r.postDataJSON().key)
    })
    await desktop.route(
      url,
      async (route) => {
        const result = await route.fetch()
        committed = result.status()
        gate.cut()
        await route.abort('failed')
      },
      { times: 1 },
    )
    await field(desktop).fill(msg)
    await click(desktop, '发送消息')
    await peer.getByText(msg, { exact: true }).waitFor()
    await offline()
    assert.equal(committed, 200)
    await reconnect()
    assert.equal(await field(desktop).inputValue(), msg)
    await click(desktop, '发送消息')
    await waitUntil(async () => (await field(desktop).inputValue()) === '', 'confirmed retry')
    assert.equal(sent.length, 2)
    assert.equal(sent[0], sent[1])
    assert.equal((await a(messages)).items.filter((r) => r.body === msg).length, 1)
    assert.deepEqual(await ids(desktop), await ids(peer))

    // Read a mention on the web while the Windows workspace shows the board.
    await click(desktop, '任务看板')
    const focus = await send(peer, '请查阅 @discussion_member。')
    await badge(projectCenter(desktop), 1, 1)
    await badge(inboxTab(twin), 1, 1)
    await mention(twin, await openInbox(twin), focus)
    await field(twin).click()
    await seen(focus)
    await badge(projectCenter(desktop), 0)
    await projectCenter(desktop).click()
    await mention(desktop, desktop.locator('.inbox-window'), focus)
    await desktop.reload()
    await row(desktop, focus).waitFor()
    assert.equal(new URL(desktop.url()).searchParams.get('message'), String(focus))
    assert.ok(await hasLocalProject(desktop))
    await field(desktop).fill('撤权时清理的未发送文字')

    const access = path + '/members/' + memberId
    const plan = await a(access + '/handoff')
    await a(access + '/remove', {
      version: plan.target.version,
      projectVersion: plan.projectVersion,
      tasks: [],
    })
    await send(peer, '移除成员后不再推送')
    for (const page of [desktop, twin]) {
      await projectDirectory(page)
      assert.equal(await page.locator('.project-card').count(), 0)
      assert.deepEqual(await ids(page), [])
      await badge(inboxTab(page), 0)
      const panel = await openInbox(page)
      await panel.getByText('创建或加入项目后，在这里查看会话').waitFor()
      await click(panel, '提到我')
      await panel.getByText('还没有人提到你').waitFor()
      assert.doesNotMatch(
        await page.locator('body').innerText(),
        /联合校对小组|改为周五同步|请查阅|移除成员后不再推送/,
      )
    }
    assert.deepEqual((await b('/messages')).items, [])
    await b(messages, undefined, [403, 404])
    await waitUntil(
      async () => !(await hasLocalProject(desktop)),
      'revoked project removed from local copies',
    )
    await client.stop()
    client = undefined
    gate.cut()
    await delay(300)
    client = await launchDesktop(gate.origin, profile, errors)
    const cold = client.page
    await projectDirectory(cold)
    assert.equal(await cold.locator('.project-card').count(), 0)
    await badge(inboxTab(cold), 0)
    const panel = await openInbox(cold)
    await panel.getByText('联网后查看项目消息').waitFor()
    assert.doesNotMatch(
      await cold.locator('body').innerText(),
      /联合校对小组|改为周五同步|撤权时清理的未发送文字/,
    )
    assert.equal(await hasLocalProject(cold), false)
    assert.deepEqual(errors, [])
  },
)
