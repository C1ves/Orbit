import { openLogin } from './open-login.mjs'
import { openDocument } from './open-document.mjs'
import { settingsSection } from './select.mjs'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { chromium } from 'playwright'
import { fixture } from './fixture.mjs'

process.env.PI_MODE = 'off'
const f = await fixture()
const failures = new Set()
const out = process.env.FOCUS_SHOTS || 'test-results/focus'
const desktop = { width: 1280, height: 900 }
const sizes = [1280, 390, 320]
const button = (p, name) => p.getByRole('button', { name, exact: true }).first()
const click = (p, name) => button(p, name).click()
const viewport = (p, width) => p.setViewportSize({ width, height: width < 500 ? 800 : 900 })
let browser,
  page,
  count = 0

// Chrome may expose a CSS variable as rgb(), color() or oklab(). Normalize
// the *computed* paint instead of matching a particular theme token.
function inspect(element, { active, keyboard, editor }) {
  const issues = []
  const context = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
  const blue = (color) => {
    context.clearRect(0, 0, 1, 1)
    context.fillStyle = color
    context.fillRect(0, 0, 1, 1)
    const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data
    return a >= 32 && b - r > 48 && b - g > 36
  }
  const ring = (s) => s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0
  const field = element.closest('.field') || element
  const related = new Set([element, field])
  if (editor) related.add(element.closest('.cm-editor'))
  for (const e of related) {
    const s = getComputedStyle(e)
    if (ring(s) && blue(s.outlineColor)) issues.push('blue outline ' + s.outlineColor)
    if (parseFloat(s.borderTopWidth) && blue(s.borderTopColor))
      issues.push('blue border ' + s.borderTopColor)
    const paint = s.boxShadow.match(/(?:rgba?|color|oklab|oklch)\([^)]*\)/g) || []
    if (paint.some(blue)) issues.push('blue shadow ' + s.boxShadow)
    if (editor && !keyboard && (ring(s) || s.boxShadow !== 'none'))
      issues.push('editor frame ' + s.outline + ' ' + s.boxShadow)
  }
  if (active && element !== document.activeElement)
    issues.push(
      'focus moved to ' + document.activeElement.tagName + '.' + document.activeElement.className,
    )
  if (keyboard && element.matches('button') && !ring(getComputedStyle(element)))
    issues.push('no keyboard indicator')
  if (keyboard && editor) {
    const shell = getComputedStyle(element.closest('.cm-editor'))
    if (!ring(shell) && shell.boxShadow === 'none') issues.push('no keyboard indicator on editor')
  }
  if (keyboard && element.closest('.auth') && element.matches('input')) {
    const other = document.querySelector(element.id === 'password' ? '#username' : '.auth .field')
    const s = getComputedStyle(field),
      idle = getComputedStyle(other)
    if (s.borderTopColor === idle.borderTopColor && s.boxShadow === idle.boxShadow && !ring(s))
      issues.push('no keyboard indicator on field')
  }
  return issues
}

async function capture(name, target, options = {}) {
  const w = page.viewportSize().width
  await target.waitFor()
  for (const colorScheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme })
    await page.evaluate(async () => {
      await document.fonts.ready
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    })
    const file = name + '-' + w + '-' + colorScheme
    const issues = await target.evaluate(inspect, options)
    for (const issue of issues) failures.add(name + ' ' + colorScheme + ' · ' + issue)
    const bounds = await page.evaluate(() => {
      const bad = []
      if (document.documentElement.scrollWidth > innerWidth + 1) bad.push('page overflow')
      for (const el of document.querySelectorAll(
        'dialog[open],.project-select .popover,.account .popover,.invite',
      )) {
        const r = el.getBoundingClientRect()
        if (el.matches('.account .popover')) {
          const anchor = el.parentElement.querySelector('.account-button').getBoundingClientRect()
          if (Math.abs(anchor.left - r.left) > 1 || Math.abs(anchor.right - r.right) > 1)
            bad.push('account actions should fit the account trigger')
          if (r.bottom > anchor.top + 1 && r.top < anchor.bottom - 1)
            bad.push('account actions overlap their trigger')
        }
        if (r.left < -1 || r.right > innerWidth + 1 || el.scrollWidth > el.clientWidth + 1)
          bad.push(el.className + ' horizontal overflow')
        if (!el.matches('.invite') && (r.top < -1 || r.bottom > innerHeight + 1))
          bad.push(el.className + ' outside viewport')
      }
      return bad
    })
    for (const issue of bounds) failures.add(file + ' · ' + issue)
    await page.screenshot({ path: out + '/' + file + '.png', animations: 'disabled' })
    count++
  }
}

async function checkAuth(mode) {
  const username = page.locator('#username')
  const password = page.locator('#password')
  await username.fill('lin_xia')
  for (const width of [1440, 1280, 1024, 390, 320]) {
    await viewport(page, width)
    await username.click()
    await capture(mode + '-username-click', username, { active: true })
    await password.click()
    await capture(mode + '-password-click', password, { active: true })
    await page.keyboard.press('Shift+Tab')
    if (mode === 'register') {
      await capture('register-nickname-tab', page.locator('#nickname'), { active: true, keyboard: true })
      await page.keyboard.press('Shift+Tab')
    }
    await capture(mode + '-username-tab', username, { active: true, keyboard: true })
    if (mode === 'register') await page.keyboard.press('Tab')
    await page.keyboard.press('Tab')
    await capture(mode + '-password-tab', password, { active: true, keyboard: true })
    await page.keyboard.press('Tab')
    await capture(mode + '-visibility-tab', button(page, '显示密码'), { active: true, keyboard: true })
  }
  await page.setViewportSize(desktop)
  console.log('Captured ' + mode + ' focus at 5 widths × 2 themes')
}

async function projectDialog(name, field, example, id) {
  await click(page, name)
  const input = page.getByLabel(field, { exact: true })
  await input.fill(example)
  for (const width of sizes) {
    await viewport(page, width)
    await input.click()
    await capture(id, input, { active: true })
    await page.keyboard.press('Tab')
    await capture(id + '-tab', button(page, '取消'), { active: true, keyboard: true })
  }
  await click(page, '取消')
  await page.setViewportSize(desktop)
}

async function sidebar() {
  if (!(await page.locator('.sidebar').isVisible())) await click(page, '展开侧栏')
  await page.locator('.sidebar').waitFor()
}
async function navigate(name) {
  await sidebar()
  await page.getByRole('navigation', { name: '工作区' }).getByRole('button', { name }).click()
  if (page.viewportSize().width < 760) await page.locator('.sidebar').waitFor({ state: 'hidden' })
}
async function actionMenu(trigger, panel, name) {
  await trigger.click()
  await panel.waitFor()
  await capture(name, trigger)
  if (name === 'account-menu') {
    const width = await trigger.evaluate(async (anchor) => {
      const root = document.documentElement
      const previous = root.style.fontSize
      root.style.fontSize = '125%'
      await document.fonts.ready
      await new Promise(requestAnimationFrame)
      await new Promise(requestAnimationFrame)
      const card = document.getElementById(anchor.getAttribute('aria-controls'))
      const difference = Math.abs(
        card.getBoundingClientRect().width - anchor.getBoundingClientRect().width,
      )
      const overflow = [...card.querySelectorAll('button')].some(
        (b) => b.scrollWidth > b.clientWidth + 1,
      )
      root.style.fontSize = previous
      return { difference, overflow }
    })
    assert.ok(width.difference <= 1 && !width.overflow, 'Account actions at 125% must fit the sidebar')
  }
  await page.keyboard.press('ArrowDown')
  await capture(name + '-keyboard', panel.locator('button').first(), { active: true, keyboard: true })
  await page.keyboard.press('End')
  if (
    !(await panel
      .locator('button')
      .last()
      .evaluate((el) => el === document.activeElement))
  )
    failures.add(name + ' End did not move to the last action')
  await page.keyboard.press('Escape')
  await panel.waitFor({ state: 'hidden' })
  if (!(await trigger.evaluate((el) => el === document.activeElement)))
    failures.add(name + ' Escape did not restore trigger focus')
}

async function checkWorkspace(width) {
  await viewport(page, width)
  if (width < 760) await page.locator('.bar [aria-label=展开侧栏]').waitFor()
  await sidebar()
  const picker = page.locator('.project-select .picker').first()
  await actionMenu(picker, page.locator('.project-select .popover'), 'project-menu')
  await actionMenu(button(page, '账号菜单'), page.locator('.account .popover'), 'account-menu')
  await navigate('项目设置')
  await settingsSection(page, '成员与邀请')
  await page.locator('.members').waitFor()
  if (!(await page.locator('.invite').isVisible())) await click(page, '生成邀请码')
  await capture('member-invite', button(page, '复制邀请码'))
  const copy = await button(page, '复制邀请码').boundingBox()
  const revoke = await button(page, '撤销邀请').boundingBox()
  if (Math.abs(copy.y - revoke.y) > 1) failures.add('Invite actions on separate rows at ' + width)
  await click(page, '撤销邀请')
  await capture('revoke-invite', button(page, '确认撤销'))
  await click(page, '取消')
  await page.locator('.invite').waitFor()
  await navigate('任务看板')
  await page.locator('.board').waitFor()
  await sidebar()
  await click(page, '搜索与命令')
  const search = page.locator('.commands input')
  await search.click()
  await capture('command-menu', search, { active: true })
  const selected = page.locator('.commands [aria-selected=true]')
  const prior = await selected.innerText()
  await page.keyboard.press('ArrowDown')
  assert.notEqual(await selected.innerText(), prior)
  const second = await selected.innerText()
  await search.press('PageDown')
  assert.notEqual(await selected.innerText(), second)
  assert.ok(
    await selected.evaluate((el) => {
      const rect = el.getBoundingClientRect()
      const parent = el.closest('[role=listbox]').getBoundingClientRect()
      return rect.top >= parent.top - 1 && rect.bottom <= parent.bottom + 1
    }),
  )
  await search.press('PageUp')
  assert.ok(await search.evaluate((el) => document.activeElement === el))
  await search.fill('核对入口地图')
  await page.getByRole('option').filter({ hasText: '入口地图' }).first().waitFor()
  await capture('command-results', search, { active: true })
  await search.press('Enter')
  const comment = page.getByPlaceholder('写下评论…')
  await comment.fill('入口已核对，明天再确认接待时间。')
  await comment.click()
  await capture('task-comment', comment, { active: true })
  await page.keyboard.press('Tab')
  await capture('task-comment-tab', button(page, '发送评论'), { active: true, keyboard: true })
  await click(page, '关闭面板')
  await page.locator('.inspector').waitFor({ state: 'hidden' })
  await sidebar()
  await openDocument(page)
  const body = page.locator('article .cm-content')
  await body.waitFor()
  await page.getByText('已保存', { exact: true }).first().waitFor()
  await capture('document-open', body, { editor: true })
  await body.click({ position: { x: 12, y: 12 } })
  if (width === 1280) {
    await page.keyboard.insertText(
      '# 校园开放日网站\n\n检查入口地图和接待安排。\n\n## 现场分工\n\n林夏负责入口指引。',
    )
    await page.locator('article .md-h1').first().waitFor()
    await page.getByText('已保存', { exact: true }).first().waitFor()
  }
  await body.getByText('检查入口地图和接待安排。').first().click()
  await capture('document-click', body, { active: true, editor: true })
  await page.keyboard.press('Shift+Tab')
  await page.keyboard.press('Tab')
  await page.locator('article.keyboard-entry .cm-editor.cm-focused').waitFor()
  await capture('document-tab', body, { active: true, editor: true, keyboard: true })
  await navigate('任务看板')
  await page.locator('.board').waitFor()
  console.log('Captured project, task, member, search and editor focus at ' + width)
}

try {
  browser = await chromium.launch({ channel: process.env.ORBIT_BROWSER || 'chrome' })
  page = await browser.newPage({ locale: 'zh-CN', viewport: desktop, reducedMotion: 'reduce' })
  page.setDefaultTimeout(8000)
  page.on('pageerror', (e) => failures.add(e.message))
  await openLogin(page, f.address)
  await page.locator('.auth .brand img').evaluate((img) => img.decode())
  await checkAuth('login')
  await click(page, '注册账号')
  await checkAuth('register')
  await page.locator('#password').fill(randomUUID())
  await click(page, '创建账号')
  await page.locator('.home').waitFor()
  await projectDialog('创建项目', '项目名称', '校园开放日网站', 'create-project')
  await projectDialog('加入项目', '邀请码', 'ORBIT2026', 'join-project')
  await click(page, '创建项目')
  await page.getByLabel('项目名称', { exact: true }).fill('校园开放日网站')
  await click(page, '创建')
  await page.locator('.board').waitFor()
  await click(page, '新建任务')
  await page.getByLabel('任务名称', { exact: true }).fill('核对入口地图')
  await click(page, '创建任务')
  await page.getByPlaceholder('写下评论…').waitFor()
  await click(page, '关闭面板')
  await page.locator('.inspector').waitFor({ state: 'hidden' })
  for (const width of sizes) await checkWorkspace(width)
  console.log(count + ' screenshots in ' + out)
  assert.deepEqual([...failures], [])
  console.log('PASS Neutral mouse focus, visible keyboard focus and responsive menus')
} catch (e) {
  if (page) await page.screenshot({ path: out + '/failure.png', animations: 'disabled' })
  throw e
} finally {
  await browser?.close()
  await f.cleanup()
}
