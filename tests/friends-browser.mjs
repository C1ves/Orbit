import assert from 'node:assert/strict'
import { randomUUID as key } from 'node:crypto'
import { chromium } from 'playwright'
import { homeAccount } from './home-actions.mjs'
import { login } from './pi-session.mjs'
import { waitUntil } from './windows-session.mjs'

process.env.PI_FORCE_OFF = '1'
const { fixture } = await import('./fixture.mjs')
let f, browser
try {
  f = await fixture()
  browser = await chromium.launch({ channel: process.env.ORBIT_BROWSER || 'chrome' })
  const errors = []
  const register = (name, nickname) => login(f, { name, nickname, password: key() }, 'register')
  const a = await register('cloud_1', '云帆')
  const b = await register('land_2', '江上的风')
  const c = await register('wind_3', '江上的风')
  const alice = (await a('/me')).user.id
  const bob = (await b('/me')).user.id
  const charlie = (await c('/me')).user.id
  const project = (await a('/projects', { name: '跨校设计小组' })).id
  const path = '/projects/' + project
  await b('/projects/join', await a(path + '/invites', {}))
  const confidential = '不共享的工作目录'
  const privateProject = (await b('/projects', { name: confidential })).id
  const privateNote = '仅在未共享的项目中可见'
  await b('/projects/' + privateProject + '/messages', { key: key(), body: privateNote })
  const visit = async (api, url = '/') => {
    const context = await browser.newContext({ locale: 'zh-CN', viewport: { width: 1280, height: 754 } })
    const page = await context.newPage()
    page.setDefaultTimeout(9500)
    page.on('pageerror', (e) => errors.push(e.message))
    await page.context().addCookies([{ name: 'orbit', value: api.cookie.split('=')[1], url: f.address }])
    await page.goto(f.address + url)
    await page.locator('[data-section="projects"]').waitFor()
    return page
  }
  const button = (root, name) => root.getByRole('button', { name, exact: true })
  const nav = (p, tab) => p.locator('[data-section="' + tab + '"]').click()
  const preview = (p, id) => p.locator('[data-peer-id="' + id + '"]')
  const contact = (p, id) => p.locator('[data-contact="' + id + '"]')
  const line = (p, body) => p.locator('.dm-entry').filter({ hasText: body })
  const send = async (p, body) => {
    await p.getByLabel('私信内容', { exact: true }).fill(body)
    await button(p.locator('.dm-compose'), '发送').click()
    await line(p, body).waitFor()
  }
  const badges = async (p, { friends = 0, direct = 0, inbox = 0 } = {}) => {
    const expected = { friends, direct, inbox }
    await waitUntil(
      async () => {
        const actual = await p
          .locator('[data-section]')
          .evaluateAll((buttons) =>
            Object.fromEntries(
              buttons.map((el) => [el.dataset.section, Number(el.querySelector('b')?.textContent || 0)]),
            ),
          )
        return Object.entries(expected).every(([tab, count]) => actual[tab] === count)
      },
      'unread navigation counts ' + JSON.stringify(expected),
    )
    assert.equal(await p.locator('.home .inbox-button').count(), 0)
  }
  const openProjectInbox = async (p, count) => {
    await nav(p, 'projects')
    await p.locator('.project-card .entry').filter({ hasText: '跨校设计小组' }).click()
    const center = button(p.locator('.team-bar'), '消息中心')
    await center
      .locator('.inbox-badge')
      .filter({ hasText: String(count) })
      .waitFor()
    assert.equal(await center.locator('.inbox-badge').innerText(), String(count))
    await center.click()
    await p.locator('.inbox-window').waitFor()
  }
  const member = await visit(a, '/?profile=' + bob)
  const friend = await visit(b)
  const outside = await visit(c)
  for (const page of [friend, outside]) {
    await page.locator('[data-section="projects"][aria-current="page"]').waitFor()
    assert.equal(await page.locator('.home-communication,.add-form,.my-handle,.direct-view').count(), 0)
  }
  const profile = member.locator('.profile-page')
  await button(profile, '加好友').waitFor()
  assert.equal(await button(profile, '发私信').count(), 0)
  assert.doesNotMatch(await profile.innerText(), new RegExp(confidential))
  const denied = async () => {
    await a('/direct/' + bob, undefined, 404)
    await a('/direct/' + bob, { key: key(), body: '同项目并不是私信权限' }, 404)
    assert.equal(
      (await a('/direct')).items.some((row) => row.peer.id === bob),
      false,
    )
  }
  await denied()
  await button(profile, '加好友').click()
  await button(profile, '撤销申请').waitFor()
  await badges(friend, { friends: 1 })
  await openProjectInbox(friend, 1)
  await button(friend.locator('.inbox-window'), '好友').click()
  const incoming = friend.locator('.incoming').filter({ hasText: 'cloud_1' })
  await incoming.waitFor()
  await denied()
  await button(incoming, '拒绝').click()
  await button(profile, '加好友').waitFor()
  await member.keyboard.press('Escape')
  await profile.waitFor({ state: 'hidden' })
  await nav(member, 'direct')
  await button(member.locator('.direct-view'), '前往好友页').click()
  await button(member, '复制我的用户名').waitFor()
  const username = member.getByLabel('好友用户名', { exact: true })
  await member.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === '好友用户名')
  assert.equal(await member.locator('.add-form').count(), 1)
  assert.equal(await member.locator('.friend-tabs,.contacts-empty').count(), 0)
  const request = async (name) => {
    await username.fill(name)
    await button(member, '发送申请').click()
  }
  await request('cloud_1')
  await member.getByText('这是你自己的用户名').waitFor()
  await request('江上的风')
  await member.getByRole('alert').filter({ hasText: '请核对完整用户名' }).waitFor()
  await request(' @LAND_2 ')
  await incoming.waitFor()
  await badges(friend, { friends: 1 })
  await member.locator('[aria-label="已发申请"][aria-pressed="true"]').waitFor()
  await button(contact(member, bob), '撤销申请').click()
  await incoming.waitFor({ state: 'detached' })
  await badges(friend)
  await request('land_2')
  await incoming.waitFor()
  await button(incoming, '接受').click()
  await contact(friend, alice).waitFor()
  await button(member, '我的好友').click()
  await contact(member, bob).waitFor()
  await badges(friend)
  await nav(friend, 'direct')
  await preview(friend, alice).getByText('@cloud_1', { exact: true }).waitFor()
  assert.equal(await friend.locator('.dm-compose,.add-form,.my-handle').count(), 0)
  assert.equal(await button(friend.locator('.direct-view'), '隐藏消息预览').count(), 0)
  await button(contact(member, bob), '查看 @land_2 的资料').click()
  await button(profile, '发私信').click()
  await member.locator('.direct-view .dm-compose').waitFor()
  console.log(
    'PASS same-project permission, exact username, nickname rejection, decline, cancel, approval and profile actions',
  )

  const first = '这是写给好友的第一条私信'
  const second = '收到，一起把书单整理好'
  await send(member, first)
  await badges(friend, { direct: 1 })
  await badges(outside)
  await preview(friend, alice).filter({ hasText: first }).waitFor()
  assert.equal(await friend.locator('.dm-entry').count(), 0)
  assert.equal(await preview(friend, alice).locator('.direct-badge').innerText(), '1')
  await button(friend, '隐藏消息预览').click()
  assert.ok(!(await friend.locator('body').textContent()).includes(first))
  const sharedNote = '项目未读单独计数'
  await a(path + '/messages', { key: key(), body: sharedNote })
  await badges(friend, { direct: 1, inbox: 1 })
  await friend.reload()
  await preview(friend, alice).waitFor()
  assert.ok(!(await friend.locator('body').textContent()).includes(first))
  assert.equal((await b('/direct')).items[0].unread, 1)
  // The preference follows this account across its open browser tabs.
  const mirror = await friend.context().newPage()
  mirror.on('pageerror', (e) => errors.push(e.message))
  mirror.setDefaultTimeout(9500)
  await mirror.goto(friend.url())
  await preview(mirror, alice).waitFor()
  assert.ok(!(await mirror.locator('body').textContent()).includes(first))
  const note = mirror.locator('.inbox-item[data-project="' + privateProject + '"]')
  await openProjectInbox(mirror, 2)
  await note.waitFor()
  assert.ok(!(await note.textContent()).includes(privateNote))
  assert.ok(!(await mirror.locator('.inbox-window').textContent()).includes(sharedNote))
  await mirror.keyboard.press('Escape')
  await mirror.locator('.inbox-window').waitFor({ state: 'hidden' })
  await button(mirror.locator('.team-bar'), '回到个人空间').click()
  await badges(mirror, { direct: 1, inbox: 1 })
  await nav(mirror, 'inbox')
  await note.waitFor()
  assert.ok(!(await note.textContent()).includes(privateNote))
  await button(mirror.locator('.project-inbox'), '显示消息预览').click()
  await note.filter({ hasText: privateNote }).waitFor()
  await preview(friend, alice).filter({ hasText: first }).waitFor()
  await mirror.close()
  assert.equal((await b('/direct')).items[0].unread, 1)
  await friend.bringToFront()
  await preview(friend, alice).click()
  await friend.locator('.direct-view .direct-room').waitFor()
  await line(friend, first).waitFor()
  await badges(friend, { inbox: 1 })
  await friend.getByLabel('私信内容').fill(second)
  await nav(friend, 'friends')
  await button(contact(friend, alice), '发私信').click()
  const reopened = friend.locator('.direct-view')
  await reopened.locator('.dm-compose textarea:enabled').waitFor()
  assert.equal(await reopened.getByLabel('私信内容').inputValue(), second)
  await button(reopened, '发送').click()
  await line(member, second).waitFor()
  await line(friend, second).hover()
  await button(line(friend, second), '编辑').click()
  const edited = second + '，周四见'
  await friend.getByLabel('私信内容').fill(edited)
  await button(friend, '保存修改').click()
  await line(member, edited).waitFor()
  await line(friend, edited).hover()
  await button(line(friend, edited), '撤回').click()
  await button(friend, '确认撤回').click()
  await member.locator('.dm-withdrawn').waitFor()
  assert.equal(await line(member, second).count(), 0)
  assert.doesNotMatch(
    await outside.locator('body').innerText(),
    new RegExp(first + '|' + second + '|' + confidential + '|' + privateNote),
  )
  console.log(
    'PASS cross-tab preview privacy, draft resumption, read, reply, edit, withdraw and third-party isolation',
  )

  await friend.context().setOffline(true)
  await line(friend, first).waitFor({ state: 'detached' })
  assert.ok(!(await friend.locator('body').innerText()).includes(first))
  const pending = '重连后只出现一次'
  await send(member, pending)
  await friend.context().setOffline(false)
  await line(friend, pending).waitFor()
  assert.equal(await line(friend, pending).count(), 1)
  const plan = await a(path + '/members/' + bob + '/handoff')
  await a(path + '/members/' + bob + '/remove', {
    version: plan.target.version,
    projectVersion: plan.projectVersion,
    tasks: [],
    recipient: null,
  })
  await send(friend, '退出共同项目后仍是好友')
  await line(member, '退出共同项目后仍是好友').waitFor()
  await nav(member, 'friends')
  await button(contact(member, bob), '查看 @land_2 的资料').click()
  await button(profile, '发私信').waitFor()
  assert.equal(await profile.locator('.open-project').count(), 0)
  assert.ok(!(await profile.innerText()).includes(confidential))
  await member.keyboard.press('Escape')
  await button(contact(member, bob), '@land_2 的更多操作').click()
  await button(member, '删除好友').click()
  await button(member.getByRole('dialog'), '删除好友').click()
  await friend.locator('.dm-entry').first().waitFor({ state: 'hidden' })
  assert.ok(!(await friend.locator('body').innerText()).includes(pending))
  await denied()
  await request('land_2')
  await nav(friend, 'friends')
  await button(incoming, '接受').click()
  await contact(friend, alice).waitFor()
  await nav(friend, 'direct')
  await preview(friend, alice).filter({ hasText: '退出共同项目后仍是好友' }).waitFor()
  await button(member, '我的好友').click()
  await contact(member, bob).waitFor()
  await button(contact(member, bob), '@land_2 的更多操作').click()
  await button(member, '屏蔽此人').click()
  await button(member.getByRole('dialog'), '屏蔽此人').click()
  await preview(friend, alice).waitFor({ state: 'detached' })
  await denied()
  await b('/friends/requests', { name: 'cloud_1' }, 404)
  await button(member, '已屏蔽').click()
  await button(contact(member, bob), '取消屏蔽').click()
  await button(member.getByRole('dialog'), '取消屏蔽').click()
  await contact(member, bob).waitFor({ state: 'detached' })
  await denied()
  await nav(outside, 'friends')
  await outside.getByLabel('好友用户名').fill('cloud_1')
  await button(outside, '发送申请').click()
  await button(member.locator('.incoming'), '接受').click()
  await contact(member, charlie).waitFor()
  await button(contact(member, charlie), '发私信').click()
  await member.locator('.dm-compose').waitFor()
  assert.equal(await line(member, first).count(), 0, 'same nickname must not reuse history')
  await homeAccount(member, '退出登录')
  await member.getByLabel('用户名', { exact: true }).waitFor()
  assert.doesNotMatch(await member.locator('body').innerText(), new RegExp(pending + '|' + first))
  assert.deepEqual(errors, [])
  console.log('PASS reconnect, leave project, revoke, re-add, block, unblock, same nickname and logout')
} finally {
  await browser?.close()
  await f?.cleanup()
}
