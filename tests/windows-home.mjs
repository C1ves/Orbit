import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID as key } from 'node:crypto'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { resolve, join, dirname, basename } from 'node:path'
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

test(
  'Windows projects, agenda and mentions follow the same account on Web, including offline access changes',
  {
    skip: process.platform !== 'win32',
    timeout: 120000,
  },
  async (t) => {
    const base = resolve('.local/windows-home')
    await mkdir(base, { recursive: true })
    const dir = await mkdtemp(join(base, 'session-'))
    process.env.ORBIT_UPLOADS = join(dir, 'files')
    const errors = []
    let f, gate, client, browser
    t.after(async () => {
      try {
        await client?.stop()
      } finally {
        await browser?.close()
        gate?.close()
        await f?.cleanup()
        if (dirname(dir) === base && basename(dir).startsWith('session-'))
          await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 })
      }
    })
    f = await fixture()
    gate = await network(f)
    const user = { name: 'home_member', password: key() }
    const owner = await login(f, { name: 'home_owner', password: key() }, 'register')
    const member = await login(f, user, 'register')
    const uid = (await member('/me')).user.id
    const name = '联合读书营 · 冬季研讨活动报名与会场安排'
    const create = async () => {
      const { id } = await owner('/projects', { name })
      await member('/projects/join', await owner('/projects/' + id + '/invites', {}))
      return id
    }
    const first = await create(),
      second = await create()
    const assign = (p, title, due) =>
      owner('/projects/' + p + '/tasks', { key: key(), assignee: uid, title, due })
    const mention = (p, text) =>
      owner('/projects/' + p + '/messages', { key: key(), body: '@' + user.name + ' ' + text })
    await assign(first, '确认活动安排', '2030-01-05')
    await assign(second, '确认活动安排', '2030-01-07')
    const initial = await mention(first, '预订教室')
    client = await launchDesktop(gate.origin, join(dir, 'profile'), errors)
    const desktop = client.page
    browser = await chromium.launch({ channel: process.env.ORBIT_BROWSER || 'chrome' })
    const web = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1240, height: 800 } })
    web.setDefaultTimeout(12000)
    web.on('pageerror', (e) => errors.push(e.name))
    await web.goto(f.address)
    const both = (action) => Promise.all([web, desktop].map(action))
    await both((p) => signIn(p, user))
    await button(desktop, '显示设置').click()
    await button(desktop, '特大').click()
    await desktop.keyboard.press('Escape')
    const inboxTab = (p) => p.locator('.home [data-section="inbox"]')
    async function checkMention(p, unread) {
      const tab = inboxTab(p)
      const summary = unread ? '1 条未读，1 条提到我' : null
      await waitUntil(
        async () => (await tab.getAttribute('aria-description')) === summary,
        unread ? 'personal mention badge' : 'cleared personal mention badge',
      )
      if (unread) assert.equal(await tab.locator('b').innerText(), '1')
      else assert.equal(await tab.locator('b').count(), 0)
    }
    async function projects(p, ids) {
      await projectDirectory(p)
      const cards = p.locator('.project-card')
      assert.equal(await cards.count(), ids.length)
      assert.equal(
        await p
          .locator(
            '.home-shortcuts, [data-section="overview"], [data-section="materials"], .full-agenda, .home .inbox-button',
          )
          .count(),
        0,
      )
      for (const id of ids) {
        const action = p.getByRole('button', { name: '项目操作，项目 #' + id, exact: true })
        const entry = cards.filter({ has: action }).locator('button.entry')
        await entry.waitFor()
        assert.equal((await entry.locator('.project-name').textContent()).trim(), name)
        if (ids.length > 1) await entry.getByText('项目 #' + id, { exact: true }).waitFor()
        else assert.equal(await entry.locator('.project-number').count(), 0)
      }
    }
    async function agenda(p, sources) {
      await p.locator('[data-section="agenda"][aria-current="page"]').waitFor()
      const list = p.locator('.full-agenda')
      const tasks = list.locator('.agenda-task')
      // Membership and agenda refresh independently. A revoked duplicate can
      // disappear from the task count before its project number is retired.
      if (sources.length === 1) {
        await waitUntil(
          async () => (await tasks.count()) === 1 && (await tasks.locator('.compact-id').count()) === 0,
          'agenda and remaining project identity to agree',
        )
      }
      await list.locator('h1').getByText(String(sources.length), { exact: true }).waitFor()
      assert.equal(await tasks.count(), sources.length)
      assert.equal(await p.locator('.project-card').count(), 0)
      assert.equal(await p.getByRole('dialog').locator('.agenda-task').count(), 0)
      assert.deepEqual(
        await tasks.locator('.compact-id').allInnerTexts(),
        sources.length === 1 ? [] : sources.map((id) => '项目 #' + id),
      )
      const labels = await tasks
        .locator('.project-link')
        .evaluateAll((links) => links.map((el) => el.title))
      assert.deepEqual(
        labels,
        sources.map((id) => (sources.length === 1 ? name : name + ' · 项目 #' + id)),
      )
    }
    async function openAgenda(p) {
      await p.locator('.home [data-section="agenda"]').click()
      await agenda(p, [first, second])
    }
    await both(async (p) => {
      await projects(p, [first, second])
      await openAgenda(p)
      await checkMention(p, true)
    })
    await inboxTab(desktop).click()
    const inbox = desktop.locator('.project-inbox')
    await button(inbox, '提到我').click()
    await inbox.locator('[data-mention="' + initial.id + '"]').click()
    await desktop.getByLabel('消息内容', { exact: true }).waitFor()
    await desktop
      .locator('[data-message-id="' + initial.id + '"]')
      .filter({ hasText: '预订教室' })
      .waitFor()
    await checkMention(web, false)
    await button(desktop, '回到个人空间').click()
    await projects(desktop, [first, second])
    await openAgenda(desktop)
    await assign(second, '提前确认接驳', '2030-01-02')
    await both(async (p) => {
      await agenda(p, [second, first, second])
      await p.locator('.agenda-task').first().getByText('提前确认接驳', { exact: true }).waitFor()
    })
    // The local host loses its route to the server, while the same user
    // keeps working in the browser. The agenda and mentions are online-only.
    await mention(second, '二号活动室')
    await both((p) => checkMention(p, true))
    gate.cut()
    const sync = desktop.getByTestId('sync-status')
    await waitUntil(
      async () => (await sync.getAttribute('aria-label'))?.includes('离线'),
      'offline desktop',
    )
    await desktop.locator('.full-agenda').getByText('联网后同步你的待办').waitFor()
    assert.equal(await desktop.locator('.agenda-task').count(), 0)
    await checkMention(desktop, false)
    assert.doesNotMatch(await desktop.locator('body').innerText(), /二号活动室|提前确认接驳/)
    await checkMention(web, true)
    const path = '/projects/' + second + '/members/' + uid
    const { target, projectVersion, tasks } = await owner(path + '/handoff')
    await owner(path + '/remove', {
      version: target.version,
      projectVersion,
      tasks: tasks.map(({ id, version }) => ({ id, version })),
      recipient: (await owner('/me')).user.id,
    })
    await agenda(web, [first])
    await sync.click()
    gate.restore()
    await button(desktop, '重新连接').click()
    await desktop.keyboard.press('Escape')
    await both(async (p) => {
      await agenda(p, [first])
      await p.locator('.agenda-task').getByText('确认活动安排', { exact: true }).waitFor()
      await checkMention(p, false)
      assert.doesNotMatch(await p.locator('body').innerText(), /提前确认接驳|二号活动室/)
      await p.locator('.home [data-section="projects"]').click()
      await projects(p, [first])
      assert.equal(
        await p.getByRole('button', { name: '项目操作，项目 #' + second, exact: true }).count(),
        0,
      )
    })
    assert.deepEqual(errors, [])
  },
)
