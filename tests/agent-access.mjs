import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { agentScopes } from '@orbit/contracts'
import { fixture } from './fixture.mjs'
import { select } from './select.mjs'

process.env.PI_MODE = 'off'
process.env.NODE_ENV = 'test'
const directory = await mkdtemp(join(tmpdir(), 'orbit-agent-access-'))
process.env.ORBIT_UPLOADS = directory
let f,
  browser,
  project,
  page,
  phase = 'setup'
const errors = []
const button = (name) => page.getByRole('button', { name, exact: true })
const click = (name) => button(name).click()
const field = (name) => page.getByLabel(name, { exact: true })
const check = (name) => page.getByRole('checkbox', { name, exact: true })
const agentName = '内容校对助手'
const headings = (name) => page.locator('.agent-grant summary').filter({ hasText: name })
const readDoc = '读取文档正文与版本',
  readFile = '检索和下载共享文件及历史版本'
const propose = '提交文档修订提案',
  revise = '为有权管理的文件发布新版'
const peerAgent = '网站预约表单与移动端访客引导体验的反馈汇总助手'
async function account(name, mobile = false) {
  const instance = await browser.newPage({
    locale: 'zh-CN',
    viewport: mobile ? { width: 320, height: 740 } : { width: 1280, height: 900 },
    hasTouch: mobile,
    colorScheme: mobile ? 'dark' : 'light',
  })
  instance.on('pageerror', (e) => errors.push(e.name))
  instance.setDefaultTimeout(8000)
  // Keep even test tokens off the system clipboard, never store the copied text.
  await instance.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async (text) => {
          if (window.denyCopy) throw new Error('clipboard disabled')
          window.copiedGuide =
            text.includes(location.origin + '/AGENT.md') &&
            text.includes('ORBIT_API_TOKEN') &&
            !text.includes('orb_')
          window.copiedReceipt =
            text.startsWith('orb_') && text === document.querySelector('.agent-token')?.textContent
        },
      },
    })
  })
  const password = randomUUID()
  async function post(path, data) {
    const res = await instance.request.post(f.address + '/api' + path, {
      headers: { origin: f.address, 'x-orbit': '1' },
      data,
    })
    assert.ok(res.ok())
    return res.json()
  }
  await post('/auth/register', { name, password })
  const uid = (await f.db.query('SELECT id FROM users WHERE name=$1', [name])).rows[0].id
  return { page: instance, uid, password, post }
}
async function show(user) {
  page = user.page
  await page.goto(f.address + '/#/' + project + '/settings/agents')
  await button('创建授权').waitFor()
}
async function dimensions() {
  await page.evaluate(() => document.fonts.ready)
  assert.ok(
    await page.evaluate(() => {
      const surfaces = [
        document.documentElement,
        ...document.querySelectorAll(
          '.agent-access, .agent-form, .agent-dialog, .agent-guide, .agent-grant, .agent-token',
        ),
      ]
      return (
        surfaces.every((el) => el.scrollWidth <= el.clientWidth + 1) &&
        [...document.querySelectorAll('.agent-dialog, .agent-access')].every((el) => {
          const rect = el.getBoundingClientRect()
          return rect.left >= -1 && rect.right <= window.innerWidth + 1
        })
      )
    }),
  )
}
async function shot(name) {
  await dimensions()
  assert.ok(
    await page.evaluate(
      () =>
        !document.querySelector('.agent-token,.issued-codes,canvas[data-private]') &&
        ![...document.querySelectorAll('[data-private] input, input[type=password]')].some(
          (el) => el.value,
        ) &&
        !document.body.innerText.includes('orb_'),
    ),
  )
  await page.screenshot({ path: 'test-results/agent-access/' + name + '.png', animations: 'disabled' })
}
async function consume() {
  const receipt = page.locator('.agent-token')
  await receipt.waitFor()
  await dimensions()
  const token = await receipt.innerText()
  assert.ok(token.startsWith('orb_'))
  await click('复制令牌')
  await button('已复制').waitFor()
  assert.ok(await page.evaluate(() => window.copiedReceipt))
  await page.keyboard.press('Escape')
  await click('继续保存')
  await click('我已保存')
  await receipt.waitFor({ state: 'detached' })
  await button('复制接入提示词').waitFor()
  assert.ok(
    await page.evaluate(
      () =>
        ![localStorage, sessionStorage].some((storage) => JSON.stringify(storage).includes('orb_')) &&
        !document.body.innerText.includes('orb_') &&
        !location.href.includes('orb_'),
    ),
  )
  return token
}
// This is the external client for our synthetic user's own grant. It has no browser session.
async function verify(token, expected, owner) {
  const res = await fetch(f.address + '/api/v1/me', {
    headers: { Authorization: 'Bearer ' + token },
    redirect: 'error',
  })
  assert.ok(res.status === expected)
  if (expected === 200) {
    const me = await res.json()
    assert.ok(me.project.id === project && me.user.id === owner.uid && me.agent.id > 0)
    return me
  }
}
async function run() {
  f = await fixture()
  browser = await chromium.launch({ channel: process.env.ORBIT_BROWSER || 'chrome' })
  const owner = await account('linxia'),
    member = await account('zhouzhou', true)
  project = (await owner.post('/projects', { name: '校园开放日网站' })).id
  await f.db.query('INSERT INTO project_members(project,uid) VALUES($1,$2)', [project, member.uid])
  phase = 'empty'
  await show(owner)
  await page.getByText('尚无授权').waitFor()
  for (const width of [1920, 1632, 1440, 1280, 1024, 390, 320]) {
    phase = 'alignment ' + width
    await page.setViewportSize({ width, height: 900 })
    await page.evaluate(
      () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
    )
    await dimensions()
    const alignment = await page.evaluate(() => {
      const rect = (selector) => document.querySelector(selector).getBoundingClientRect()
      const first = rect('.setup-side nav svg')
      const title = rect('.setup-title')
      if (!first.width) return title.left === rect('.agent-actions').left
      const section = rect('.setup-section h2')
      const row = rect('.agent-actions')
      return (
        first.left === title.left &&
        first.left === rect('.bar h1').left &&
        title.top === section.top &&
        Math.abs(first.top + first.height / 2 - row.top - row.height / 2) <= 1
      )
    })
    assert.ok(alignment, 'Settings alignment at ' + width)
  }
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.locator('.sidebar').waitFor()
  await shot('empty')
  await click('创建授权')
  const name = field('Agent 名称')
  await name.fill('ORBIT_API_TOKEN=placeholder')
  assert.ok((await name.inputValue()) === '' && (await button('生成令牌').isDisabled()))
  await name.fill(agentName)
  const days = field('有效期（天）')
  assert.ok((await days.inputValue()) === '30')
  await days.fill('366')
  assert.ok(await button('生成令牌').isDisabled())
  await days.fill('7')
  phase = 'owner preset'
  await field('权限预设').click()
  await page.getByRole('option', { name: '项目协调' }).waitFor()
  await shot('presets')
  await page.keyboard.press('Escape')
  await select(page, '权限预设', '项目协调')
  assert.ok(!(await check(propose).count()))
  await check(readDoc).check()
  await check(propose).check()
  await check(readFile).check()
  await check(revise).check()
  await check('读取白板对象').check()
  await shot('privileges')
  await check(readDoc).uncheck()
  assert.ok(!(await check(propose).count()))
  await check(readDoc).check()
  assert.ok(!(await check(propose).isChecked()))
  await select(page, '权限预设', '只读')
  assert.ok(!(await check(revise).count()))
  await select(page, '权限预设', '项目协调')
  assert.ok(!(await check(revise).isChecked()))
  await check(propose).check()
  await check(revise).check()
  await select(page, '权限预设', '完全权限')
  assert.equal(await page.locator('.agent-form input[type=checkbox]').count(), 0)
  const allScopes = page.locator('.agent-form .grant-scopes')
  assert.ok((await allScopes.innerText()).includes('指派和调整待处理任务'))
  await shot('full-1280')
  phase = 'issue'
  await click('生成令牌')
  const token = await consume()
  phase = 'identify'
  const me = await verify(token, 200, owner)
  assert.equal(me.agent.preset, 'full')
  assert.deepEqual(me.scopes.slice().sort(), Object.keys(agentScopes).sort())
  assert.ok(
    me.agent.name === agentName &&
      me.scopes.includes('tasks:assign') &&
      me.scopes.includes('documents:propose') &&
      me.scopes.includes('files:revise'),
  )
  phase = 'guide'
  await click('复制接入提示词')
  assert.ok(await page.evaluate(() => window.copiedGuide))
  const links = await page.locator('.agent-docs a').evaluateAll((nodes) => nodes.map((n) => n.pathname))
  assert.deepEqual(links, ['/AGENT.md', '/openapi.json', '/SKILL.md'])
  await shot('guide')
  await page.locator('.agent-guide summary').click()
  await click('刷新授权')
  await page.locator('.agent-meta').filter({ hasText: '最近使用' }).first().waitFor()
  await headings(agentName).click()
  await shot('details')
  phase = 'rotate'
  await click('轮换令牌')
  await shot('rotate')
  await click('确认轮换')
  const updated = await consume()
  assert.ok(updated !== token)
  await verify(token, 401)
  const renewed = await verify(updated, 200, owner)
  assert.ok(renewed.agent.id === me.agent.id)
  await page.reload()
  await headings(agentName).waitFor()
  assert.ok(!(await page.locator('.agent-token').count()))
  phase = 'second authorization'
  await page.evaluate(() => (window.denyCopy = true))
  await click('创建授权')
  const extraName = '资料整理助手'
  await field('Agent 名称').fill(extraName)
  await click('生成令牌')
  const extra = await page.locator('.agent-token').innerText()
  await click('复制令牌')
  await page.getByText('无法访问剪贴板，请选中上方令牌手动复制。').waitFor()
  await click('我已保存')
  await click('复制接入提示词')
  await page.locator('.agent-prompt').waitFor()
  assert.ok(!(await page.locator('.agent-prompt').innerText()).includes('orb_'))
  await page.evaluate(() => (window.denyCopy = false))
  await headings(extraName).waitFor()
  assert.ok((await page.locator('.agent-grant').count()) === 2)
  const extraInfo = await verify(extra, 200, owner)
  assert.ok(extraInfo.agent.id !== me.agent.id)
  await page.locator('.agent-guide summary').click()
  await page.setViewportSize({ width: 1024, height: 790 })
  await shot('multiple-1024')
  await page.setViewportSize({ width: 1280, height: 900 })
  phase = 'member'
  await f.db.query("UPDATE sessions SET reauthenticated=now()-interval '6 min' WHERE uid=$1", [
    member.uid,
  ])
  await show(member)
  assert.ok(!(await headings(agentName).count()))
  await click('创建授权')
  await field('当前密码').waitFor()
  await shot('issue-320')
  await button('生成令牌').scrollIntoViewIfNeeded()
  await page.waitForFunction(
    () =>
      document.querySelector('.agent-dialog footer').getBoundingClientRect().bottom <=
      window.innerHeight,
  )
  await shot('issue-confirm-320')
  await page.locator('.agent-dialog').evaluate((node) => (node.scrollTop = 0))
  await field('Agent 名称').fill(peerAgent)
  await field('权限预设').click()
  await page.getByRole('option', { name: '处理任务' }).waitFor()
  assert.ok(!(await page.getByRole('option', { name: '项目协调' }).count()))
  await shot('presets-320')
  await page.keyboard.press('Escape')
  await select(page, '权限预设', '完全权限')
  const memberScopes = await page.locator('.agent-form .grant-scopes').innerText()
  assert.ok(!memberScopes.includes('指派') && memberScopes.includes('发布新版'))
  await shot('full-320')
  await select(page, '权限预设', '处理任务')
  await check(readFile).check()
  await check(revise).check()
  await page.setViewportSize({ width: 390, height: 844 })
  await shot('scope-390')
  await select(page, '权限预设', '只读')
  await check(readFile).uncheck()
  await page.setViewportSize({ width: 320, height: 360 })
  await field('当前密码').focus()
  await field('当前密码').scrollIntoViewIfNeeded()
  assert.ok(
    await field('当前密码').evaluate((el) => {
      const rect = el.getBoundingClientRect()
      return document.elementFromPoint(rect.left + 20, rect.top + rect.height / 2) === el
    }),
  )
  await shot('reauth-compact')
  await field('当前密码').fill(member.password)
  await page.setViewportSize({ width: 320, height: 740 })
  await click('生成令牌')
  const peerToken = await consume()
  const peer = await verify(peerToken, 200, member)
  assert.deepEqual(peer.scopes, ['tasks:read'])
  await shot('guide-320')
  await page.locator('.agent-guide summary').click()
  await headings(peerAgent).click()
  await shot('details-320')
  phase = 'revoke'
  page = owner.page
  assert.ok(!(await headings(peerAgent).count()))
  await headings(agentName).click()
  await click('撤销授权')
  await shot('revoke')
  await click('确认撤销')
  await headings('已撤销').waitFor()
  await verify(updated, 401)
  await verify(extra, 200, owner)
  await verify(peerToken, 200, member)
  phase = 'expiry'
  await f.db.query(
    "UPDATE agent_grants SET created=now()-interval '2 days',last_used=now()-interval '30 hours',expires=now()-interval '1 day' WHERE id=$1",
    [extraInfo.agent.id],
  )
  await click('刷新授权')
  await headings('已到期').waitFor()
  await headings(agentName).click()
  await headings(extraName).click()
  assert.ok(!(await button('轮换令牌').count()))
  await verify(extra, 401)
  await shot('inactive')
  phase = 'archive'
  const work = '任务跟进助手'
  await click('创建授权')
  await field('Agent 名称').fill(work)
  await select(page, '权限预设', '处理任务')
  await check(readDoc).check()
  await click('生成令牌')
  const workToken = await consume()
  const before = await verify(workToken, 200, owner)
  assert.ok(before.scopes.includes('tasks:work') && before.scopes.includes('documents:read'))
  const version = (await f.db.query('SELECT version FROM projects WHERE id=$1', [project])).rows[0]
    .version
  await owner.post('/projects/' + project + '/archive', { version })
  const archived = await verify(workToken, 200, owner)
  assert.ok(archived.project.archived)
  assert.deepEqual(archived.scopes.sort(), ['documents:read', 'tasks:read'])
  await page.reload()
  await page.getByText('项目已归档，仅可撤销授权。').waitFor()
  await headings(work).click()
  const retained = page.locator('.agent-grant[open] .grant-scopes')
  assert.ok((await retained.innerText()).includes(readDoc))
  assert.ok(!(await retained.innerText()).includes('开始与提交本人负责的任务'))
  await shot('archived-scopes')
  page = member.page
  await page.reload()
  await page.getByText('项目已归档，仅可撤销授权。').waitFor()
  assert.ok(!(await button('创建授权').count()))
  await headings(peerAgent).click()
  assert.ok(!(await button('轮换令牌').count()))
  await shot('archived-320')
  await click('撤销授权')
  await shot('revoke-320')
  await click('确认撤销')
  await headings('已撤销').waitFor()
  await verify(peerToken, 401)
  assert.ok(!errors.length)
  console.log(
    'PASS Agent access: scoped presets, one-time receipt, isolated members, independent API client, rotation, revocation and archive',
  )
}
try {
  await run()
} catch (e) {
  const lines = (String(e?.stack).match(/agent-access\.mjs:\d+/g) || []).slice(0, 5)
  console.error('FAIL', phase, e?.name, lines, errors)
  process.exitCode = 1
} finally {
  await browser?.close()
  await f?.cleanup()
  await rm(directory, { recursive: true, force: true })
}
