import { openLogin } from './open-login.mjs'
import { openDocument } from './open-document.mjs'
import { select } from './select.mjs'
import { writing } from './writing.mjs'
import { readDoc } from './read-doc.mjs'
import { intercept } from './upstream.mjs'
import { recovery } from './recovery.mjs'
import { layouts } from './layout.mjs'
import { assistant } from './assistant.mjs'
import { canvas } from './canvas.mjs'
import { docs } from './docs.mjs'
import { fixture } from './fixture.mjs'
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { hashPassword } from '../apps/api/src/password.ts'
const smoke = process.argv.includes('--smoke')
mkdirSync('test-results', { recursive: true })
process.env.PI_MODE = 'off'
const stub = intercept()
const adminPassword = randomUUID()
process.env.ORBIT_ADMIN_PASSWORD_HASH = await hashPassword(adminPassword)
const f = await fixture()
let browser, a, b, admin
const errors = []
const capture = (p, name) =>
  p.screenshot({
    mask: [p.locator('[data-private],#password')],
    path: 'test-results/' + name + '.png',
    animations: 'disabled',
  })
async function shot(p, name) {
  if (smoke) return
  await capture(p, name)
  if (
    ![
      'auth',
      'register',
      'first',
      'home',
      'members',
      'return',
      'document',
      'canvas',
      'chat',
      'usage',
      'platform',
      'settings',
      'calls',
      'audit',
    ].includes(name)
  )
    return
  const viewport = p.viewportSize()
  for (const width of [320, 390, 1024, 1280, 1440]) {
    await p.setViewportSize({ width, height: width < 500 ? 800 : 900 })
    for (const colorScheme of ['light', 'dark']) {
      await p.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
      await p.evaluate(
        () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
      )
      assert.ok(
        await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        'overflow ' + name + ' ' + width,
      )
      await capture(p, name + '-' + width + '-' + colorScheme)
    }
  }
  await p.setViewportSize(viewport)
  await p.emulateMedia({ colorScheme: 'light', reducedMotion: 'no-preference' })
}
const btn = (p, name) => p.getByRole('button', { name, exact: true }).first()
const click = (p, name) => btn(p, name).click()
async function page() {
  const p = await (
    await browser.newContext({ locale: 'zh-CN', viewport: { width: 1440, height: 900 } })
  ).newPage()
  p.on('dialog', (d) => d.accept())
  p.setDefaultTimeout(6000)
  p.on('console', (m) => {
    if (m.type() === 'error' && !m.text().startsWith('Failed to load resource:'))
      errors.push(m.text().slice(0, 200))
  })
  p.on('pageerror', (e) => {
    errors.push(e.message)
    console.error(e)
  })
  p.on('console', (m) => {
    if (m.type() === 'warning' || m.type() === 'error') console.log(m.text().slice(0, 180))
  })
  await openLogin(p, f.address)
  await btn(p, '注册账号').waitFor()
  return p
}
async function auth(p, name, signup = false) {
  if (signup) await click(p, '注册账号')
  await p.getByLabel('用户名', { exact: true }).fill(loginName(name))
  if (signup) await p.getByLabel('昵称', { exact: true }).fill(name)
  await p.locator('input[type=password]').fill(name === 'admin' ? adminPassword : 'orbit-test-123-2026')
  await click(p, signup ? '创建账号' : '登录')
  await p.locator('.home,.shell').first().waitFor()
}
const loginName = (name) => ({ 林夏: 'lin_xia', 周舟: 'zhou_zhou' })[name] ?? name
const names = ['林夏', '周舟']
async function taskFlow() {
  a = await page()
  b = await page()
  await a.locator('.auth .brand img').evaluate((img) => img.decode())
  await a.locator('.orbit-art image').evaluateAll((images) =>
    Promise.all(
      images.map((image) => {
        const check = new Image()
        check.src = image.href.baseVal
        return check.decode()
      }),
    ),
  )
  assert.equal(await a.locator('.orbit-art image').count(), 2)
  await shot(a, 'auth')
  const desktop = a.viewportSize()
  await a.setViewportSize({ width: 320, height: 540 })
  assert.equal(await a.locator('.orbit-art').isVisible(), false)
  const primary = await a.locator('.auth .primary').boundingBox()
  assert.ok(primary && primary.y + primary.height <= 540)
  await a.setViewportSize(desktop)
  await click(a, '注册账号')
  await shot(a, 'register')
  await a.getByLabel('用户名', { exact: true }).fill(loginName(names[0]))
  await a.getByLabel('密码', { exact: true }).fill('short')
  await click(a, '显示密码')
  assert.equal(await a.locator('#password').getAttribute('type'), 'text')
  await a.locator('#password').press('Enter')
  await a.getByRole('alert').filter({ hasText: '8 个字符' }).waitFor()
  await shot(a, 'register-error')
  await click(a, '返回登录')
  assert.equal(await a.locator('#password').inputValue(), '')
  assert.equal(await a.locator('#username').inputValue(), loginName(names[0]))
  await Promise.all([auth(a, names[0], true), auth(b, names[1], true)])
  await shot(a, 'first')
  await click(a, '创建项目')
  await a.getByLabel('项目名称', { exact: true }).fill('校园开放日网站')
  await click(a, '创建')
  await a.locator('.board').waitFor()
  await shot(a, 'empty')
  await a.locator('.project-select .picker').click()
  await click(a, '我的项目')
  await a.locator('.entry').first().waitFor()
  await shot(a, 'home')
  assert.equal(await a.locator('.orbit-art').count(), 0)
  await a.locator('.entry').first().click()
  await click(a, '账号菜单')
  await click(a, '退出登录')
  await auth(a, names[0])
  if (await a.locator('.home').isVisible()) await a.locator('.entry').first().click()
  await a.getByRole('button', { name: /查看项目成员/ }).click()
  await a.locator('.setup-section .members').waitFor()
  await shot(a, 'members')
  await click(a, '生成邀请码')
  const code = await a.locator('code').first().innerText()
  await click(b, '加入项目')
  await b.getByLabel('邀请码', { exact: true }).fill(code)
  await click(b, '加入')
  await a.locator('.person').getByText(names[1]).waitFor()
  await click(a, '任务看板')
  await click(a, '新建任务')
  await a.locator('.task-form .no-date').waitFor()
  await shot(a, 'new-task')
  const formDate = a.locator('.task-form input[type=date]')
  await formDate.fill('2028-01-08')
  await click(a, '清除截止日期')
  assert.equal(await formDate.inputValue(), '')
  await a.getByLabel('任务名称', { exact: true }).fill('修复移动端导航')
  const description = '适配校园开放日网站手机端菜单。375 px 下可访问全部导航项。'
  await a.getByLabel('描述', { exact: true }).fill(description)
  assert.equal(await a.getByLabel('验收标准', { exact: true }).count(), 0)
  await select(a, '负责人', names[1] + ' · @zhou_zhou')
  const creating = a.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith('/tasks'))
  await click(a, '创建任务')
  assert.ok(!('acceptance' in (await creating).postDataJSON()))
  const due = a.locator('.detail input[type=date]')
  await due.waitFor()
  assert.equal(await due.inputValue(), '')
  await b.locator('.card').first().click()
  await b.locator('.detail').getByText(description, { exact: true }).waitFor()
  assert.equal(await b.locator('.detail').getByText('验收标准').count(), 0)
  const facts = b.locator('.detail .facts')
  await facts.filter({ hasText: '不限' }).waitFor()
  const dateSet = '2028-01-08'
  await due.fill(dateSet)
  await facts.filter({ hasText: dateSet }).waitFor()
  await click(a, '清除截止日期')
  await facts.filter({ hasText: '不限' }).waitFor()
  await a.locator('.detail .no-date').waitFor()
  await click(a, '撤销')
  await facts.filter({ hasText: dateSet }).waitFor()
  await click(a, '清除截止日期')
  await facts.filter({ hasText: '不限' }).waitFor()
  await a.locator('.detail .no-date').waitFor()
  assert.equal((await f.db.query('SELECT due FROM tasks ORDER BY id LIMIT 1')).rows[0].due, null)
  assert.equal(await b.locator('.card .due').count(), 0)
  console.log('PASS blank, clear, undo, unlimited due date, nullable storage and live teammate view')
  await click(b, '开始任务')
  await b.getByPlaceholder('写下评论…').fill('已处理，请验收')
  await click(b, '发送评论')
  await a.locator('.comment').getByText('已处理，请验收').waitFor()
  await click(b, '提交验收')
  await b.getByPlaceholder('写下评论…').fill('保留草稿')
  await click(a, '退回修改')
  await a.getByPlaceholder('退回原因').fill('菜单遮挡登录按钮')
  await click(a, '退回任务')
  await b.locator('.rejection').waitFor()
  assert.equal(await b.getByPlaceholder('写下评论…').inputValue(), '保留草稿')
  await shot(b, 'return')
  await click(b, '提交验收')
  await click(a, '验收通过')
  await click(b, '视图选项')
  await b.getByText('已完成 1 / 1').waitFor()
  await b.keyboard.press('Escape')
  await click(a, '关闭面板')
  await click(b, '关闭面板')
  console.log('PASS registration, login, join, SSE, assignment, comment, return, resubmit and approve')
}
async function fullRegression() {
  await docs({ a, b, click, shot })
  await canvas({ a, b, click, shot })
  admin = await page()
  await auth(admin, 'admin')
  await assistant({ a, b, admin, click, shot, f, stub })
  await layouts({ a, b, f, click, shot })
  const resourceId = await writing({ a, b, admin, f, click, shot })
  await admin.close()
  const expected = await recovery({ a, b, f, click, shot })
  a = await page()
  await auth(a, names[0])
  if (await a.locator('.home').isVisible()) await a.locator('.entry').first().click()
  await openDocument(a)
  await a.getByText('已保存', { exact: true }).waitFor()
  assert.equal(await readDoc(a), expected)
  await select(a, '切换资源', '来宾接待案')
  await a.locator('.reference.done').waitFor()
  await a
    .locator('.cm-content')
    .getByText(/离线保留的分组名单/)
    .first()
    .waitFor()
  await click(a, '更多')
  await click(a, '版本历史')
  await a.locator('.timeline').getByText('志愿者确认稿').waitFor()
  await a.locator('.timeline').getByText('恢复完成').first().waitFor()
  await shot(a, 'writing-restart')
  await click(a, '关闭历史')
  await a.locator('.reference.done').click()
  await a
    .locator('.detail h2')
    .getByText('修复移动端导航')
    .or(a.locator('.detail h2').filter({ hasText: '修复移动端导航' }))
    .first()
    .waitFor()
  await click(a, '关闭面板')
  const other = await page()
  await auth(other, 'admin')
  const pid = (await f.db.query('select id from projects order by id limit 1')).rows[0].id
  assert.equal(
    (
      await other.request.get(
        f.address + '/api/projects/' + pid + '/resources/' + resourceId + '/versions',
      )
    ).status(),
    404,
  )
  await other.close()
  console.log('PASS version history, restored task reference and membership after restart')
  await click(a, '在线白板')
  await a.locator('.note-link.done').waitFor()
  await click(a, '任务看板')
  await a.locator('.card').filter({ hasText: '修复移动端导航' }).click()
  await a.locator('.comment').getByText('已处理，请验收').waitFor()
  // Six workflow events plus four date changes, including undo.
  assert.equal(await a.locator('.event').count(), 10)
  assert.equal(await a.locator('.event').filter({ hasText: '更新任务' }).count(), 4)
  console.log('PASS fresh browser, snapshots, links, comments and history restored')
}
try {
  browser = await chromium.launch({ channel: process.env.ORBIT_BROWSER || 'chrome' })
  console.log(browser.version())
  await taskFlow()
  if (!smoke) await fullRegression()
  assert.deepEqual(errors, [])
} catch (e) {
  for (const [i, p] of [a, b, admin].entries())
    if (p && !p.isClosed()) {
      await capture(p, 'failure-' + i)
      console.log((await p.locator('body').innerText()).slice(-450))
    }
  throw e
} finally {
  await browser?.close()
  stub.reset()
  await f.cleanup()
}
