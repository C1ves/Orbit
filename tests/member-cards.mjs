import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { chromium } from 'playwright'
import { fixture } from './fixture.mjs'
import { login } from './pi-session.mjs'
import { linkMap } from './urls.mjs'
import { select } from './select.mjs'

process.env.PI_MODE = 'off'
const f = await fixture()
let browser
try {
  const join = async (name, nickname) => {
    const api = await login(f, { name, nickname, password: randomUUID() }, 'register')
    return Object.assign(api, { user: (await api('/me')).user })
  }
  const owner = await join('lin_xia', '林夏')
  const project = (await owner('/projects', { name: '春季设计市集 · 现场与视觉' })).id
  const base = '/projects/' + project
  const invite = await owner(base + '/invites', {})
  const team = []
  for (const [name, nickname] of [
    ['chen_wei', '陈苇'],
    ['zhou_zhou', '林夏'],
    ['xu_chen', '许晨'],
    ['l_' + 'w'.repeat(22), '陈思源 · 视觉与影像编辑团队负责人'],
    ['lin_qi', '林齐'],
    ['chen_han', '陈寒'],
    ['zhou_yi', '周一'],
    ['zhen_zhen', '郑真'],
    ['yan_ke', '颜可'],
    ['ren_xi', '任曦'],
    ['yu_min', '于敏'],
  ]) {
    const member = await join(name, nickname)
    await member('/projects/join', { code: invite.code })
    team.push(member)
  }
  const [admin, peer] = team
  const former = team.at(-1),
    disabled = team.at(-2)
  await owner(base + '/members/' + admin.user.id + '/role', { role: 'admin', version: 1 }, 200, 'PATCH')
  const departure = await former(base + '/members/' + former.user.id + '/handoff')
  await former(base + '/leave', {
    tasks: [],
    version: departure.target.version,
    projectVersion: departure.projectVersion,
  })
  await f.db.query('UPDATE users SET disabled=true WHERE id=$1', [disabled.user.id])
  for (const member of [owner, admin, peer]) {
    await owner(base + '/tasks', {
      key: randomUUID(),
      title: '核对物料 · ' + member.user.name,
      assignee: member.user.id,
    })
  }
  for (let i = 0; i < 4; i++) {
    await owner(base + '/invites', {})
    const old = await owner(base + '/invites', {})
    await owner(base + '/invites/' + old.id, null, 200, 'DELETE')
  }
  const urls = await linkMap(f)
  browser = await chromium.launch({ channel: process.env.ORBIT_BROWSER || 'chrome' })
  const errors = []
  const button = (p, name) => p.getByRole('button', { name, exact: true })
  const focused = async (locator) => {
    assert.ok(await locator.evaluate((el) => document.activeElement === el), locator.toString())
  }
  async function open(account) {
    const p = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1440, height: 900 } })
    p.setDefaultTimeout(8000)
    p.on('pageerror', (error) => errors.push(error.name))
    await p
      .context()
      .addCookies([{ url: f.address, name: 'orbit', value: account.cookie.split('=')[1] }])
    await p.goto(urls.href('/' + project + '/settings/members'))
    await p.locator('.members .person').first().waitFor()
    return p
  }
  const p = await open(owner)
  const members = p.locator('.members')
  const card = (who) => members.locator('[data-member="' + who.user.id + '"]')
  const action = (who) => button(members, who.user.name + ' 的成员操作')
  const search = p.getByLabel('搜索成员')
  const collaborators = members.getByRole('region', { name: '协作成员', exact: true })
  const codes = members.locator('code[data-private]')
  await codes.first().waitFor()
  assert.equal(await codes.count(), 1)
  // Check the button payloads without touching the host clipboard or logging invite codes.
  await p.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        async writeText(text) {
          const code = document.querySelector('.invite code').textContent
          window.copiedInvite =
            text === code
              ? 'code'
              : text === location.origin + '/#invite=' + code
                ? 'link'
                : 'unexpected'
        },
      },
    })
  })
  await button(members, '复制邀请码').click()
  assert.equal(await p.evaluate(() => window.copiedInvite), 'code')
  await button(members, '复制邀请链接').click()
  assert.equal(await p.evaluate(() => window.copiedInvite), 'link')
  assert.equal(await collaborators.locator('section.person').count(), 6)
  assert.equal(await card(peer).locator('.role').innerText(), '成员')
  assert.equal(await card(owner).locator('.role').innerText(), '所有者')
  assert.ok(await card(disabled).locator('.identity').isDisabled())
  await button(members, '协作成员下一页').click()
  assert.equal(await collaborators.locator('section.person').count(), 2)
  await search.fill('@zhou_ZHOU')
  assert.equal(await members.locator('.person').count(), 1)
  assert.ok(await card(peer).isVisible())
  await search.fill('林夏')
  assert.equal(await members.locator('.person').count(), 2)
  await search.fill('没有匹配')
  await button(members, '清除筛选').click()
  await focused(search)
  await select(p, '筛选角色', '已停用')
  assert.equal(await members.locator('.person').count(), 1)
  await action(disabled).press('ArrowDown')
  assert.equal(await button(members, '设为管理员').count(), 0)
  await p.keyboard.press('Escape')
  await select(p, '筛选角色', '所有角色')
  async function check(label) {
    await p.evaluate(async () => {
      await document.fonts.ready
      await Promise.all(
        document
          .getAnimations()
          .filter((a) => a.effect.getTiming().iterations === 1)
          .map((a) => a.finished.catch(() => {})),
      )
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
    })
    const issues = await members.evaluate((root) => {
      const problems = []
      for (const el of [
        root,
        ...root.querySelectorAll(
          '.person,.person-body,.identity,.member-grid,.member-group,.member-filters,.member-toolbar,.invite-header,.invitations,.invite,.key-line,.actions,.former,.segments,.names,.group-pages,[data-orbit-popup]',
        ),
      ]) {
        const box = el.getBoundingClientRect()
        if (!box.width) continue
        if (box.left < -1 || box.right > innerWidth + 1 || el.scrollWidth > el.clientWidth + 1)
          problems.push('overflow ' + el.className)
        if (el.matches('[data-orbit-popup]') && (box.top < -1 || box.bottom > innerHeight + 1))
          problems.push('menu clipped')
        if (el.matches('.identity')) {
          const menu = el.parentElement.querySelector('.options')?.getBoundingClientRect()
          if (menu && menu.left < box.right - 1 && menu.bottom > box.top && menu.top < box.bottom)
            problems.push('menu overlaps identity')
        }
        if (el.matches('.actions')) {
          const [copy, , revoke] = el.querySelectorAll('button')
          if (Math.abs(copy.getBoundingClientRect().y - revoke.getBoundingClientRect().y) > 1)
            problems.push('invite actions split')
        }
      }
      return problems
    })
    assert.deepEqual(issues, [], label)
  }
  await members.locator('.records').click()
  assert.equal(await codes.count(), 3)
  await button(members, '有效邀请下一页').click()
  assert.equal(await codes.count(), 2)
  await members.getByRole('button', { name: /历史邀请/ }).click()
  assert.equal(await codes.count(), 0)
  assert.equal(await members.locator('.past-entry').count(), 3)
  await button(members, '历史邀请下一页').click()
  assert.equal(await members.locator('.past-entry').count(), 1)
  await members.getByRole('button', { name: /有效邀请/ }).click()
  assert.equal(await codes.count(), 3)
  for (const [width, height, font, colorScheme] of [
    [1440, 900, 'normal', 'light'],
    [1280, 800, 'small', 'dark'],
    [960, 720, 'large', 'light'],
    [390, 760, 'normal', 'dark'],
    [320, 560, 'larger', 'light'],
  ]) {
    await p.setViewportSize({ width, height })
    await p.emulateMedia({ colorScheme, reducedMotion: width < 500 ? 'reduce' : 'no-preference' })
    await p.evaluate((font) => {
      localStorage.setItem('orbit-font', font)
      window.dispatchEvent(new StorageEvent('storage', { key: 'orbit-font' }))
    }, font)
    await check('invite ' + width)
    await action(peer).scrollIntoViewIfNeeded()
    await action(peer).press('ArrowDown')
    await focused(button(members, '设为管理员'))
    await check('member menu ' + width)
    await p.keyboard.press('End')
    await focused(button(members, '移除成员'))
    await p.keyboard.press('Escape')
    await focused(action(peer))
  }
  await members.locator('.records').click()
  await select(p, '筛选角色', '已离开')
  await check('former')
  await button(members, '重新邀请').click()
  await members
    .locator('.code-detail')
    .getByText(/于敏|yu_min/)
    .waitFor()
  await focused(button(members, '复制邀请码'))
  await action(peer).click()
  await button(members, '设为管理员').click()
  await button(p, '确认任命').click()
  await card(peer).locator('.role').getByText('管理员').waitFor()
  await p.getByRole('dialog').waitFor({ state: 'hidden' })
  await focused(action(peer))
  await button(members, peer.user.name + ' 的未完成任务 1 项').click()
  await urls.wait(p, '/' + project + '/board?member=' + peer.user.id)
  await p
    .getByText('核对物料 · ' + peer.user.name, { exact: true })
    .first()
    .waitFor()
  const ordinary = await open(team[2])
  assert.equal(await ordinary.locator('.invitations,.invite-header,[data-private]').count(), 0)
  await ordinary.getByRole('combobox', { name: '筛选角色' }).click()
  assert.equal(await ordinary.getByRole('option', { name: '已离开' }).count(), 0)
  await ordinary.keyboard.press('Escape')
  assert.equal(await ordinary.locator('.members .options').count(), 1)
  assert.deepEqual(errors, [])
  console.log(
    'PASS project member groups, paging, role changes, invitation scope, keyboard focus and task filters',
  )
} finally {
  await browser?.close()
  await f.cleanup()
}
