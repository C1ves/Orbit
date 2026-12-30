import { openLogin } from './open-login.mjs'
import { randomUUID as key } from 'node:crypto'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { login } from './pi-session.mjs'
import { signIn, button, waitUntil } from './windows-session.mjs'

process.env.PI_FORCE_OFF = '1'
const { fixture } = await import('./fixture.mjs')
const f = await fixture()
let browser
try {
  browser = await chromium.launch({ channel: process.env.ORBIT_BROWSER || 'chrome' })
  const errors = []
  const creds = { name: 'workspace_user', password: key() }
  const peer = await login(f, creds, 'register')
  const owner = await login(f, { name: 'sender', password: key() }, 'register')
  const uid = (await peer('/me')).user.id
  const north = '冬季训练计划 · 每周四下午算法讨论和目标复盘'
  const south = '译者小组'
  const privateName = '另一项目私有标题' + key()
  const join = async (name) => {
    const id = (await owner('/projects', { name })).id
    const base = '/projects/' + id
    await peer('/projects/join', { code: (await owner(base + '/invites', {})).code })
    return { id, base }
  }
  const p = await join(north),
    q = await join(south)
  const hidden = await owner('/projects', { name: privateName })
  const send = (room, body) => owner(room.base + '/messages', { body, key: key() })
  const taskTitle = '更新题解文档'
  const task = await owner(p.base + '/tasks', {
    key: key(),
    title: taskTitle,
    assignee: uid,
    due: '2024-01-01',
  })
  const first = await send(p, '请先准备好习题')
  const mention = await send(p, '@workspace_user 帮忙核对题解')
  const last = await send(q, '请核对译文')
  await send({ base: '/projects/' + hidden.id }, '@workspace_user 机密正文')
  const page = async () => {
    const tab = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1250, height: 800 } })
    tab.setDefaultTimeout(8000)
    tab.on('pageerror', (e) => errors.push(e.message))
    await openLogin(tab, f.address)
    await signIn(tab, creds)
    await tab.locator('.home').waitFor()
    return tab
  }
  const a = await page(),
    b = await page()
  const access = (tab) => tab.locator('.home [data-section=inbox],.shell .inbox-button:visible').first()
  const count = (tab, n) =>
    waitUntil(
      async () => {
        const hint = await access(tab).getAttribute('aria-description')
        return n ? hint?.startsWith(n + ' 条未读') : !hint
      },
      'expected ' + n + ' unread messages',
    )
  const center = (tab) => tab.locator('.project-inbox, .inbox-window')
  const row = (tab, id) => tab.locator('[data-message-id="' + id + '"]')
  const open = async (tab) => {
    await access(tab).click()
    await center(tab).waitFor()
  }
  const check = async (tab, description) => {
    const problems = await tab.evaluate(async () => {
      await document.fonts.ready
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
      const bad = []
      for (const el of document.querySelectorAll(
        'html,.home-bar,.home-band,.home-links,.home-top,.project-tools,.project-corner,.project-card,.project-filters,.project-search,.agenda-task,.agenda-meta,.inbox-window,.project-inbox,.inbox-item,.inbox-subject,.inbox-filters,.team-bar,.bar,.team-end,.home .destinations button,.home .entry,.project-name',
      )) {
        const r = el.getBoundingClientRect()
        if (!r.width) continue
        if (r.left < -1 || r.right > innerWidth + 1 || el.scrollWidth > el.clientWidth + 2)
          bad.push([el.className, el.scrollWidth, el.clientWidth, r.left, r.right])
      }
      return bad
    })
    assert.deepEqual(
      problems,
      [],
      description + ' ' + tab.viewportSize().width + ' ' + JSON.stringify(problems),
    )
  }
  const noLeak = async (tab, words) => {
    const text = await tab.locator('body').innerHTML()
    for (const word of words) assert.ok(!text.includes(word), 'inaccessible text rendered')
  }
  await Promise.all([count(a, 3), count(b, 3)])
  await a.bringToFront()
  await button(a, '待办任务').click()
  const agenda = a.locator('.full-agenda')
  await agenda.getByText(taskTitle).waitFor()
  await check(a, 'personal work')
  await agenda.getByText(taskTitle).click()
  await a.waitForURL(/\/p\/[^/]+\/task\//)
  await a.locator('.inspector').getByText(taskTitle, { exact: true }).first().waitFor()
  await count(a, 3)
  await button(a, '回到个人空间').click()
  await a.locator('[data-section=projects][aria-current=page]').waitFor()
  await open(a)
  await button(center(a), '提到我').click()
  await center(a)
    .locator('[data-mention="' + mention.id + '"]')
    .waitFor()
  await count(a, 3)
  await button(a, '我的项目').click()
  await open(a)
  assert.equal(await button(center(a), '全部会话').getAttribute('aria-pressed'), 'true')
  await waitUntil(
    async () => (await center(a).locator('.inbox-item').count()) === 2,
    'two member conversations',
  )
  await noLeak(a, [privateName, '机密正文'])
  await button(center(a), '未读').click()
  assert.equal(await center(a).locator('.inbox-item').count(), 2)
  assert.equal(await center(a).locator('.inbox-item').first().getAttribute('data-project'), String(q.id))
  await button(center(a), '提到我').click()
  const card = center(a).locator('[data-mention="' + mention.id + '"]')
  await card.waitFor()
  assert.equal(await center(a).locator('.inbox-item').count(), 1)
  await button(a, '我的项目').click()
  await button(a, '显示设置').click()
  await button(a, '特大').click()
  await a.keyboard.press('Escape')
  for (const w of [1440, 1080, 970, 853, 760, 640, 550, 390, 320]) {
    await a.setViewportSize({ width: w, height: w < 600 ? 720 : 680 })
    await a.emulateMedia({ colorScheme: w < 760 ? 'dark' : 'light' })
    await check(a, 'project home')
  }
  await open(a)
  await button(center(a), '提到我').click()
  await card.waitFor()
  await check(a, 'mentions')
  await a.setViewportSize({ width: 1160, height: 790 })
  await card.click()
  await row(a, mention.id).waitFor()
  assert.equal(new URL(a.url()).searchParams.get('message'), String(mention.id))
  await Promise.all([count(a, 1), count(b, 1)])
  await noLeak(a, [privateName, '机密正文'])
  assert.ok(await row(a, first.id).isVisible())
  console.log('PASS personal task, scoped previews, narrow layouts, @ location and receipt sync')

  await open(a)
  await button(center(a), '未读').click()
  await center(a)
    .locator('[data-project="' + q.id + '"]')
    .waitFor()
  assert.equal(await center(a).locator('.inbox-item').count(), 1)
  const update = await send(q, '@workspace_user 新译文')
  await count(a, 2)
  await center(a)
    .getByText(/新译文/)
    .waitFor()
  const edit = await owner(
    q.base + '/messages/' + update.id,
    { body: '译文校对完毕', version: 1 },
    200,
    'PATCH',
  )
  await center(a)
    .getByText(/译文校对完毕/)
    .waitFor()
  await noLeak(a, ['新译文'])
  await owner(q.base + '/messages/' + update.id, { version: edit.version }, 200, 'DELETE')
  await center(a)
    .getByText(/消息已撤回/)
    .waitFor()
  await count(a, 1)
  await center(a).locator('.inbox-item').click()
  await row(a, last.id).waitFor()
  await Promise.all([count(a, 0), count(b, 0)])
  await open(a)
  await button(center(a), '未读').click()
  await center(a).getByText('所有消息都已读').waitFor()
  await button(center(a), '提到我').click()
  await card.waitFor()
  const { target, projectVersion, tasks } = await owner(p.base + '/members/' + uid + '/handoff')
  await owner(p.base + '/members/' + uid + '/remove', {
    version: target.version,
    projectVersion,
    tasks: tasks.map(({ id, version }) => ({ id, version })),
    recipient: (await owner('/me')).user.id,
  })
  await center(a).getByText('还没有人提到你').waitFor()
  await waitUntil(
    async () => (await b.locator('.home .entry').count()) === 1,
    'removed project cleared at home',
  )
  for (const tab of [a, b]) await noLeak(tab, [north, taskTitle, '帮忙核对题解', '译文校对完毕'])
  assert.ok(await row(a, last.id).isVisible())
  await send(p, '@workspace_user 已经退出的项目')
  await count(a, 0)
  await a.keyboard.press('Escape')
  await open(a)
  await center(a)
    .locator('[data-project="' + q.id + '"]')
    .waitFor()
  assert.equal(await center(a).locator('.inbox-item').count(), 1)
  await a.keyboard.press('Escape')
  await owner(q.base + '/trash', { version: 1, name: south })
  for (const tab of [a, b]) {
    await tab.locator('.home .catalog-block.empty').waitFor()
    await noLeak(tab, [north, south, '请核对译文', '已经退出的项目'])
  }
  await owner('/project-trash/' + q.id + '/restore', { version: 2 })
  await a.locator('.home .entry').filter({ hasText: south }).waitFor()
  await open(a)
  await center(a)
    .locator('[data-project="' + q.id + '"]')
    .waitFor()
  await count(a, 0)
  assert.deepEqual(errors, [])
  console.log('PASS cross-project delivery, edits, withdrawals, remote removal and trash recovery')
} finally {
  await browser?.close()
  await f.cleanup()
}
