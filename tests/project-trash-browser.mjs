import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { fixture } from './fixture.mjs'
import { login } from './pi-session.mjs'
import { linkMap } from './urls.mjs'

process.env.ORBIT_UPLOADS = await mkdtemp(join(tmpdir(), 'orbit-trash-ui-'))
process.env.NODE_ENV = 'test'
process.env.PI_MODE = 'off'
delete process.env.ORBIT_ADMIN_PASSWORD_HASH
const f = await fixture()
const errors = []
const password = randomUUID()
let browser
const button = (page, name) => page.getByRole('button', { name, exact: true })
const click = (page, name) => button(page, name).click()
const dialog = (page, name) => page.getByRole('dialog', { name, exact: true })
async function open(api, url) {
  const context = await browser.newContext({
    locale: 'zh-CN',
    viewport: { width: 1440, height: 900 },
    reducedMotion: 'no-preference',
  })
  const [name, value] = api.cookie.split('=')
  await context.addCookies([{ name, value, url: f.address }])
  const page = await context.newPage()
  page.setDefaultTimeout(9000)
  page.on('pageerror', (e) => errors.push(e.name + ' ' + e.message.slice(0, 150)))
  page.on('response', (r) => {
    if (r.status() >= 500) errors.push('HTTP ' + r.status())
  })
  await page.goto(url)
  return page
}
async function checkLayout(page, label, width = 1440, dark = false) {
  await page.setViewportSize({ width, height: width < 500 ? 668 : 900 })
  await page.emulateMedia({ colorScheme: dark ? 'dark' : 'light' })
  await page.evaluate(async (large) => {
    document.documentElement.style.fontSize = large ? '125%' : ''
    await document.fonts.ready
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
  }, width < 500)
  const overflow = await page.evaluate(() => {
    const failed = []
    for (const el of document.querySelectorAll(
      'dialog[open], .modal, .trash-content, .trash-cards article, .decision-recipient, .lifecycle-line, .setup, .setup-section, .setup-inner, .setup-side, .trash-actions, .trash-info h3, .setup-title',
    )) {
      if (el.clientWidth && el.scrollWidth > el.clientWidth + 2)
        failed.push(el.className + ' ' + el.clientWidth + ' / ' + el.scrollWidth)
    }
    return failed
  })
  assert.deepEqual(overflow, [], label)
}
async function verify(page) {
  const auth = dialog(page, '验证身份')
  await auth.locator('input[type=password]').fill(password)
  await click(auth, '验证并继续')
  await auth.waitFor({ state: 'hidden' })
}
try {
  browser = await chromium.launch({ channel: process.env.ORBIT_BROWSER || 'chrome' })
  const owner = await login(f, { name: 'owner', password }, 'register')
  const member = await login(f, { name: 'member', password: randomUUID() }, 'register')
  const initial = '展览作品与年度汇报'
  const name = '联合策展与采购交接 · ' + 'COLLECTIONS'.repeat(7) + '-华南展馆'
  const { id } = await owner('/projects', { name: initial })
  const path = '/projects/' + id
  const invite = await owner(path + '/invites', {})
  await member('/projects/join', { code: invite.code })
  const urls = await linkMap(f)
  const settings = urls.href('/' + id + '/settings/lifecycle')
  const a = await open(owner, settings)
  const b = await open(member, settings)
  await button(a, '删除项目').waitFor()
  await b.locator('.lifecycle').waitFor()
  assert.equal(await button(b, '删除项目').count(), 0)
  const expire = () =>
    f.db.query(
      'UPDATE sessions SET reauthenticated=NULL WHERE uid=(SELECT id FROM users WHERE name=$1)',
      ['owner'],
    )
  const sidebar = button(a, '收起侧栏').first()
  await sidebar.hover()
  await a.waitForTimeout(580)
  assert.equal(await a.locator('[role=tooltip]').count(), 0)
  await sidebar.click()
  await button(a, '展开侧栏').first().focus()
  await a.waitForTimeout(580)
  assert.equal(await a.locator('[role=tooltip]').count(), 0)
  await click(a, '展开侧栏')
  await checkLayout(a, 'management')
  await click(a, '删除项目')
  const remove = dialog(a, '删除项目')
  const confirm = remove.getByLabel('确认项目名称')
  await confirm.fill(initial + 'X')
  assert.equal(await button(remove, '移入回收站').isDisabled(), true)
  await confirm.fill(initial)
  await confirm.press('Enter')
  assert.equal(await remove.count(), 1)
  await owner(path, { name, timezone: 'Asia/Shanghai', version: 1 }, 200, 'PATCH')
  await click(remove, '移入回收站')
  await remove.getByRole('alert').waitFor()
  assert.equal((await owner('/project-trash')).items.length, 0)
  await click(remove, '刷新项目')
  await a.locator('.setup-title').filter({ hasText: name }).waitFor()
  await checkLayout(a, 'management-long')
  await checkLayout(a, 'management-large', 320, true)
  await checkLayout(a, 'management-return')
  await expire()
  await click(a, '删除项目')
  await confirm.fill(name)
  await checkLayout(a, 'confirm')
  await click(remove, '移入回收站')
  await verify(a)
  await a.locator('.home').waitFor()
  await b.locator('.home').waitFor()
  await a.getByText('项目已移入回收站，可在我的项目中恢复').waitFor()
  await click(b, '项目回收站')
  await b.getByText('回收站为空').waitFor()
  assert.equal(await b.locator('.trash-cards').count(), 0)
  await click(a, '项目回收站')
  const bin = dialog(a, '项目回收站')
  await button(bin, '永久删除').waitFor()
  await checkLayout(a, 'bin')
  await checkLayout(a, 'bin-320', 320, true)
  await click(bin, '永久删除')
  const purge = dialog(a, '永久删除项目')
  await purge.waitFor()
  assert.equal(await button(purge, '确认永久删除').isDisabled(), true)
  await checkLayout(a, 'purge-320', 320, true)
  await a.keyboard.press('Escape')
  await purge.waitFor({ state: 'detached' })
  assert.equal(await bin.isVisible(), true)
  assert.equal(await button(bin, '永久删除').evaluate((b) => document.activeElement === b), true)
  await a.keyboard.press('Escape')
  await bin.waitFor({ state: 'detached' })
  assert.equal(await button(a, '项目回收站').evaluate((b) => document.activeElement === b), true)
  await checkLayout(a, 'home-no-projects')
  await click(a, '项目回收站')
  await click(bin, '恢复项目')
  await click(dialog(a, '从回收站恢复项目'), '确认恢复')
  await bin.getByText('回收站为空').waitFor()
  await a.locator('.projects article').waitFor()
  assert.equal((await member(path + '/board')).project.name, name)
  await a.goto(settings)
  const restored = (await owner(path + '/board')).project
  await owner(path + '/archive', { version: restored.version })
  await button(a, '恢复项目').waitFor()
  await click(a, '删除项目')
  await confirm.fill(name)
  await click(remove, '移入回收站')
  await a.locator('.home').waitFor()
  const other = []
  for (let i = 0; i < 6; i++) {
    const title = i === 0 ? name : '校庆项目 ' + i
    const row = await owner('/projects', { name: title })
    await owner('/projects/' + row.id + '/trash', { version: 1, name: title })
    other.push(row.id)
  }
  await click(a, '项目回收站')
  const search = bin.getByLabel('搜索已删除的项目')
  await search.fill(name)
  await a.waitForFunction(() => document.querySelectorAll('.trash-cards article').length === 2)
  assert.equal(await bin.getByRole('article').count(), 2)
  await search.fill('#' + id)
  await a.waitForFunction(() => document.querySelectorAll('.trash-cards article').length === 1)
  assert.equal(await bin.getByRole('article').count(), 1)
  await bin.getByText(/已归档/).waitFor()
  await expire()
  await click(bin, '永久删除')
  await purge.getByLabel('确认项目名称').fill(name)
  await checkLayout(a, 'purge')
  await click(purge, '确认永久删除')
  await dialog(a, '验证身份').waitFor()
  assert.equal(await a.locator('dialog[open]').count(), 3)
  await a.keyboard.press('Escape')
  await purge.getByRole('alert').waitFor()
  assert.equal((await owner('/project-trash')).items.length, 7)
  await click(purge, '确认永久删除')
  await verify(a)
  await purge.waitFor({ state: 'detached' })
  await bin.getByText('项目 #' + id + ' 已永久删除').waitFor()
  const remaining = await owner('/project-trash')
  assert.deepEqual(
    remaining.items.map((p) => p.id).sort((a, b) => a - b),
    other,
  )
  await search.fill('')
  await checkLayout(a, 'many')
  await checkLayout(a, 'many-320', 320, true)
  assert.deepEqual(errors, [])
  console.log(
    'PASS owner-only trash, live eviction, stale-name protection, 3 modal layers, focus return, restore, archived, same-name purge, long text, sidebar tips',
  )
} finally {
  await browser?.close()
  await f.cleanup()
  await rm(process.env.ORBIT_UPLOADS, { recursive: true, force: true })
}
