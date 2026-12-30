import test from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'
import { login } from './pi-session.mjs'
import {
  button,
  executable,
  launchDesktop,
  network,
  projectDirectory,
  signIn,
  waitUntil,
} from './windows-session.mjs'

process.env.PI_MODE = 'off'
const { fixture } = await import('./fixture.mjs')

// The --background host replaces only the final Shell call. WebView2 still
// sends the real request, handles permission and delivers trusted callbacks.
function observe() {
  const record = (window.orbitNotices = { requests: [], shown: 0, clicked: 0 })
  window.Notification = new Proxy(window.Notification, {
    construct(target, args) {
      const notice = Reflect.construct(target, args)
      record.requests.push(args)
      notice.addEventListener('show', (e) => {
        if (e.isTrusted) record.shown++
      })
      notice.addEventListener('click', (e) => {
        if (e.isTrusted) record.clicked++
      })
      return notice
    },
  })
}

test(
  'Windows background notifications are opt-in, private, scoped and cleared on read or revocation',
  { skip: process.platform !== 'win32', timeout: 150000 },
  async (t) => {
    // Leave room for WebView2's per-origin storage paths in deep checkouts.
    const base = resolve(tmpdir())
    const dir = await mkdtemp(join(base, 'orbit-notify-'))
    process.env.ORBIT_UPLOADS = join(dir, 'files')
    const errors = []
    let client, page, f, gate
    t.after(async () => {
      try {
        await client?.stop()
      } finally {
        gate?.close()
        await f?.cleanup()
        if (dirname(dir) === base && basename(dir).startsWith('orbit-notify-'))
          await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 })
      }
    })
    f = await fixture()
    gate = await network(f)
    const owner = { name: 'notify_owner', password: randomUUID() }
    const member = { name: 'notify_reader', password: randomUUID() }
    const a = await login(f, owner, 'register')
    const b = await login(f, member, 'register')
    const memberId = (await b('/me')).user.id
    const id = (await a('/projects', { name: '私有团队' })).id
    const path = '/projects/' + id
    await b('/projects/join', { code: (await a(path + '/invites', {})).code })

    const tab = (name) => page.locator('.home [data-section="' + name + '"]')
    const toggle = (selector) =>
      page.locator(selector).getByRole('switch', { name: 'Windows 系统通知', exact: true })
    const record = () => page.evaluate(() => window.orbitNotices)
    const shown = (n) => waitUntil(async () => (await record()).shown === n, 'host notification ' + n)
    const checked = (value) =>
      waitUntil(
        async () => (await toggle('.project-inbox').getAttribute('aria-checked')) === String(value),
        'notification switch ' + value,
      )
    async function switchFrom(value, change = false) {
      await tab('inbox').click()
      await checked(value)
      assert.equal(await page.locator('.home .inbox-button, .inbox-window').count(), 0)
      if (change) {
        await toggle('.project-inbox').click()
        await checked(!value)
      }
      await tab('projects').click()
      await projectDirectory(page)
      await page.locator('.project-inbox').waitFor({ state: 'detached' })
    }
    async function clickIcon(icon, expected) {
      await promisify(execFile)(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-File',
          resolve('clients/windows/Packaging/Close-TestDesktop.ps1'),
          '-ProcessId',
          String(client.pid),
          '-Executable',
          executable,
          '-ClickNotification',
          String(icon),
        ],
        { windowsHide: true, timeout: 12000 },
      )
      // Only a trusted native click can open this dialog from personal space.
      // The switch on the full project inbox page is a separate control.
      if (expected) await toggle('.inbox-window').waitFor()
      else await delay(200)
      assert.equal(await page.locator('.inbox-window').isVisible(), expected)
      assert.equal(await toggle('.inbox-window').isVisible(), expected)
    }
    let inbox
    async function start(origin, restart = false) {
      client = await launchDesktop(origin, join(dir, 'browser'), errors)
      page = client.page
      inbox = undefined
      page.on('response', async (r) => {
        if (!r.ok() || new URL(r.url()).pathname !== '/api/messages') return
        const result = await r.json().catch(() => null)
        if (result) inbox = result.items
      })
      if (restart) {
        await page.addInitScript(observe)
        await page.reload()
      } else {
        await page.getByLabel('用户名', { exact: true }).waitFor()
        await page.evaluate(observe)
        await signIn(page, member)
      }
      await tab('inbox').waitFor()
      await waitUntil(
        () => inbox?.some((row) => row.project === id),
        'initial membership and unread counts',
      )
    }
    async function stop() {
      await client.stop()
      client = undefined
      await delay(300)
    }
    async function post(body, author = a) {
      const message = await author(path + '/messages', { key: randomUUID(), body })
      await waitUntil(() => inbox?.some((row) => row.latest === message.id), 'live inbox update')
      return message.id
    }

    await start(f.address)
    await switchFrom(false)
    assert.equal(await page.evaluate(() => Notification.permission), 'default')
    await post('关闭时只增加未读数')
    await switchFrom(false, true)
    await post('自己的消息', b)
    await post('私密方案.pdf')
    await shown(1)
    await post('合并普通提醒')
    await post('请查看 @notify_reader')
    await shown(2)
    assert.deepEqual(
      (await record()).requests,
      ['你有新消息', '有人提到了你'].map((body) => [
        'Orbit',
        { body, tag: 'orbit-messages', silent: true },
      ]),
    )
    await clickIcon(1, false)
    await clickIcon(2, true)
    assert.equal((await record()).clicked, 1)
    await page.keyboard.press('Escape')
    await page.locator('.inbox-window').waitFor({ state: 'hidden' })

    const through = await post('另一端已读')
    await shown(3)
    await b(path + '/messages/read', { through })
    await waitUntil(
      () => inbox?.some((row) => row.readThrough === through && row.unread === 0),
      'remote read receipt',
    )
    await clickIcon(3, false)
    await post('等待关闭提醒')
    await shown(4)
    await switchFrom(true, true)
    await clickIcon(4, false)
    await post('关闭后保持静默')
    await switchFrom(false, true)
    assert.equal((await record()).requests.length, 4)
    assert.equal((await record()).clicked, 1)
    await stop()

    // Same Windows profile and account, different service address.
    await start(gate.origin)
    await switchFrom(false)
    await stop()
    await start(f.address, true)
    await switchFrom(true)
    assert.deepEqual((await record()).requests, [], 'unread history must not trigger a new alert')
    await post('移除成员前')
    await shown(1)
    const memberPath = path + '/members/' + memberId
    const plan = await a(memberPath + '/handoff')
    await a(memberPath + '/remove', {
      version: plan.target.version,
      projectVersion: plan.projectVersion,
      tasks: [],
    })
    await waitUntil(() => inbox?.length === 0, 'updated membership scope')
    await clickIcon(1, false)
    assert.equal((await record()).clicked, 0)
    await b('/projects/join', { code: (await a(path + '/invites', { recipient: memberId })).code })
    await waitUntil(() => inbox?.some((row) => row.project === id), 'restored membership')
    await switchFrom(true)
    const uid = (await a('/me')).user.id
    await a('/friends/requests', { name: member.name })
    await tab('friends').locator('b').waitFor()
    assert.equal(await tab('friends').getAttribute('aria-description'), '1 条好友申请')
    assert.equal(await tab('inbox').getAttribute('aria-description'), null)
    assert.equal(await tab('direct').getAttribute('aria-description'), null)
    const invite = (await b('/friends')).incoming[0]
    await b('/friends/requests/' + invite.id + '/accept', {})
    // The first alert requires a known friend, even with no previous messages.
    // Let the real client load the directory before the first message arrives.
    const direct = tab('direct')
    const contact = page.locator('.direct-view [data-peer-id="' + uid + '"]')
    const unread = contact.locator('.direct-badge')
    await direct.click()
    await contact.waitFor()
    await tab('friends').locator('b').waitFor({ state: 'detached' })
    assert.equal(await unread.count(), 0)
    await tab('projects').click()
    await projectDirectory(page)
    const privateText = '私信正文和发送人不能出现在 Windows 通知'
    const whisper = (body) => a('/direct/' + memberId, { key: randomUUID(), body })
    await whisper(privateText)
    await shown(2)
    await direct.locator('b').waitFor()
    assert.equal(await direct.getAttribute('aria-description'), '1 条未读')
    assert.equal(await tab('inbox').getAttribute('aria-description'), null)
    assert.equal(await tab('friends').getAttribute('aria-description'), null)
    assert.deepEqual((await record()).requests.at(-1), [
      'Orbit',
      { body: '你有新消息', tag: 'orbit-messages', silent: true },
    ])
    await clickIcon(2, true)
    await button(page.locator('.inbox-window'), '好友对话').click()
    await contact.filter({ hasText: privateText }).click()
    await page.locator('.dm-entry').filter({ hasText: privateText }).waitFor()
    await direct.click()
    await page.locator('.dm-entry').first().waitFor({ state: 'detached' })
    await contact.waitFor()
    const incoming = await whisper('另一端读完私信')
    await shown(3)
    await contact.filter({ hasText: incoming.body }).waitFor()
    await unread.waitFor()
    await b('/direct/' + uid + '/read', { through: incoming.id })
    await unread.waitFor({ state: 'detached' })
    await direct.locator('b').waitFor({ state: 'detached' })
    assert.equal(await direct.getAttribute('aria-description'), null)
    await contact.waitFor()
    await clickIcon(3, false)
    await whisper('撤销好友关系前')
    await shown(4)
    await a('/friends/' + memberId + '/remove', {})
    await contact.waitFor({ state: 'detached' })
    await clickIcon(4, false)
    assert.equal((await record()).clicked, 1)
    await post('退出登录前')
    await shown(5)
    await button(page.locator('.home'), '账号菜单').click()
    const account = page.getByRole('group', { name: '账号操作', exact: true })
    await button(account, '退出登录').click()
    await page.getByLabel('用户名', { exact: true }).waitFor()
    await clickIcon(5, false)
    assert.equal((await record()).clicked, 1)
    await waitUntil(
      () =>
        page.evaluate(
          () => !Object.keys(localStorage).some((k) => k.startsWith('orbit-message-notifications:')),
        ),
      'notification preference cleanup',
    )
    await signIn(page, owner)
    await switchFrom(false)
    assert.deepEqual(errors, [])
  },
)
