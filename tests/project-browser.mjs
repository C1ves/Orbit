import { openLogin } from './open-login.mjs'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { chromium } from 'playwright'
import { linkMap } from './urls.mjs'
import { fixture } from './fixture.mjs'
import { select, settingsSection as section } from './select.mjs'
import { openDocument } from './open-document.mjs'

const directory = await mkdtemp(join(tmpdir(), 'orbit-project-browser-'))
const out = 'test-results/project'
await mkdir(out, { recursive: true })
process.env.ORBIT_UPLOADS = directory
process.env.NODE_ENV = 'test'
process.env.PI_MODE = 'off'
delete process.env.ORBIT_ADMIN_PASSWORD_HASH

const siteA = '开放日 · 签到与参观',
  siteB = '摄影组作品集'
const owner = 'zhou',
  admin = 'lin',
  member = 'wang'
let browser,
  f,
  urls,
  phase = '准备环境',
  captures = 0
const sensitive = new Set(),
  errors = []
const start = (label) => {
  phase = label
  console.log('CHECK', label)
}
const button = (page, name) => page.getByRole('button', { name, exact: true })
const click = (p, name) => button(p, name).click()
const label = (page, name) => page.getByLabel(name, { exact: true })
const dialog = (p) => p.locator('dialog[open]').last()
const text = (page, name) => page.getByText(name, { exact: true })
const roleMenu = (p, name) => button(p, name + ' 的成员操作')
const group = (p) => p.getByRole('group', { name: '切换项目', exact: true })
const body = (p) => p.locator('article .cm-content').first()
const roles = (p, who) =>
  p
    .locator('section.person')
    .filter({ has: text(p, who) })
    .locator('.role')
const widths = [1440, 1024, 390, 320]
async function viewport(p, width, dark) {
  await p.setViewportSize({ width, height: width === 320 ? 640 : width < 500 ? 844 : 900 })
  await p.emulateMedia({ colorScheme: dark ? 'dark' : 'light' })
  await p.waitForFunction(
    (mode) => document.documentElement.dataset.theme === mode,
    dark ? 'dark' : 'light',
  )
  await settle(p)
}
async function settle(p) {
  await p.evaluate(async () => {
    await document.fonts.ready
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
  })
}
async function checkBounds(p, shot) {
  if (shot) await p.locator('.toast').waitFor({ state: 'hidden' })
  await settle(p)
  const failed = await p.evaluate(() => {
    const errors = []
    if (document.documentElement.scrollWidth > innerWidth + 1) errors.push('document')
    for (const el of document.querySelectorAll(
      'dialog[open], .setup, .setup-inner, .setup-section, section.person, .member-filters, .project-form, [data-orbit-popup], [role="listbox"], .canvas-shell, .studio, .palette, .extra-tools, .lifecycle-line, .invitations, .setup-side, .handoff, .storage, .activity',
    )) {
      const rect = el.getBoundingClientRect()
      if (!rect.width || !rect.height) continue
      const popup = el.matches('dialog[open],[data-orbit-popup],[role="listbox"]')
      if (
        rect.left < -1 ||
        rect.right > innerWidth + 1 ||
        el.scrollWidth > el.clientWidth + 2 ||
        (popup && (rect.top < -1 || rect.bottom > innerHeight + 1))
      )
        errors.push(
          [el.tagName, el.className, Math.round(rect.x), Math.round(rect.width), el.scrollWidth].join(
            ' ',
          ),
        )
    }
    return errors
  })
  assert.deepEqual(failed, [], phase + ' ' + p.viewportSize().width + ' / ' + failed.join(' · '))
  if (!shot) return
  assert.ok(!(await p.locator('input[type="password"]:visible').count()))
  await p.screenshot({
    path: out + '/' + shot + '.png',
    animations: 'disabled',
    mask: [
      p.locator(
        '[data-private],.invitations code,dialog input[autocomplete="one-time-code"],input[type="password"]',
      ),
      label(p, '邀请码'),
    ],
    maskColor: '#8d939b',
  })
  captures++
}
async function page(width, dark, existing) {
  const context =
    existing ??
    (await browser.newContext({
      locale: 'zh-CN',
      reducedMotion: 'reduce',
      colorScheme: dark ? 'dark' : 'light',
      viewport: { width, height: width === 320 ? 640 : width < 500 ? 844 : 900 },
      hasTouch: width < 500,
      isMobile: width < 500,
    }))
  const p = await context.newPage()
  p.setDefaultTimeout(8500)
  p.on('pageerror', (error) => errors.push(phase + ' ' + error.name))
  p.on('response', (res) => {
    if (res.status() >= 500) errors.push(phase + ' HTTP ' + res.status())
  })
  return p
}
async function register(p, name, entry = f.address) {
  await openLogin(p, entry)
  await click(p, '注册账号')
  await label(p, '用户名').fill(name)
  const password = randomUUID()
  sensitive.add(password)
  await label(p, '密码').fill(password)
  await click(p, '创建账号')
  await p.locator('.home').waitFor()
}
async function project(p, name) {
  await label(p, '项目名称').fill(name)
  const created = p.waitForResponse(
    (r) => r.url() === f.address + '/api/projects' && r.request().method() === 'POST',
  )
  await click(dialog(p), '创建')
  const { id } = await (await created).json()
  await urls.refresh()
  await urls.wait(p, '/' + id + '/board')
  await p.locator('.board').waitFor()
  return id
}
async function sidebar(p) {
  if (!(await p.locator('.sidebar').isVisible())) await button(p, '展开侧栏').first().click()
  await p.locator('.sidebar').waitFor()
}
async function go(p, name) {
  await sidebar(p)
  const nav = p.getByRole('navigation', { name: '工作区' })
  await nav
    .getByRole('button', { name: new RegExp(name) })
    .first()
    .click()
  if (p.viewportSize().width < 760) await p.locator('.sidebar').waitFor({ state: 'hidden' })
}
async function menu(p) {
  if (!(await p.locator('.project-select .picker:visible').count())) await sidebar(p)
  await p.locator('.project-select .picker:visible').first().click()
  await group(p).waitFor()
  await checkBounds(p)
}
async function switchTo(p, name, id) {
  await menu(p)
  await click(group(p), name)
  await urls.wait(p, '/' + id + '/board')
  await p.locator('.board').waitFor()
}
async function inspectMenu(p, name) {
  const control = p.getByRole('combobox', { name, exact: true })
  await control.click()
  const list = p.getByRole('listbox', { name, exact: true })
  await list.waitFor()
  await checkBounds(p)
  await p.keyboard.press('ArrowDown')
  await p.keyboard.press('Escape')
  await list.waitFor({ state: 'hidden' })
  assert.ok(await control.evaluate((el) => document.activeElement === el))
}
async function members(p) {
  await go(p, '项目设置')
  await section(p, '成员与邀请')
  await label(p, '搜索成员').waitFor()
}
async function invite(p) {
  await click(p, '生成邀请码')
  const item = p.locator('.invitations code[data-private]').first()
  await item.waitFor()
  const code = await item.innerText()
  assert.ok(/^[a-f\d]{12,32}$/i.test(code))
  sensitive.add(code)
  return code
}
async function joinProject(p, code, name, anonymous = false) {
  if (!anonymous) {
    await menu(p)
    await click(group(p), '加入项目')
    await label(p, '邀请码').fill(code)
  }
  await p.locator('.join-preview').getByText(name, { exact: true }).waitFor()
  assert.ok(!p.url().includes(code))
  const saved = await p.evaluate(() => JSON.stringify([localStorage, sessionStorage]))
  assert.ok(!saved.includes(code))
  await click(dialog(p), '加入')
  await p.locator('.board').waitFor()
}
async function decision(p, title, shot) {
  const modal = dialog(p)
  await modal.waitFor()
  await button(modal, title).waitFor()
  await checkBounds(p, shot)
  await click(modal, title)
  await modal.waitFor({ state: 'hidden' })
}
async function promote(p, name, on) {
  await roleMenu(p, name).click()
  const action = on ? '设为管理员' : '收回管理权'
  await click(p, action)
  await decision(p, on ? '确认任命' : '收回管理权')
  await roles(p, name)
    .filter({ hasText: on ? '管理员' : '成员' })
    .waitFor()
}
async function doc(p, readonly = false) {
  await sidebar(p)
  await openDocument(p)
  await p
    .locator('article .cm-content[aria-readonly="' + readonly + '"]')
    .first()
    .waitFor()
}
async function canvas(p, readonly = false) {
  await go(p, '在线白板')
  await p.locator('.surface[data-ready=true]').waitFor()
  await button(p, '便签').waitFor({ state: readonly ? 'hidden' : 'visible' })
}
async function planCanvas(p) {
  const area = await p.locator('.surface').boundingBox()
  async function draw(tool, x, y, words) {
    await click(p, tool)
    await p.mouse.click(area.x + x, area.y + y)
    if (tool === '矩形') await click(p, '编辑文字')
    await label(p, '白板文字').fill(words)
    await p.keyboard.press('Control+Enter')
    await p.keyboard.press('Escape')
  }
  await draw('文字', 280, 110, '早场接待')
  await draw('便签', 280, 220, '08:30  东门集合\n核对来访名单\n领取胸牌和对讲机')
  await draw('便签', 528, 220, '09:00  开放签到\n小林引导参观\n小王负责签到台')
  await draw('便签', 776, 220, '10:15  启程参观\n先到科技展厅\n再去图书馆')
  await draw('矩形', 528, 428, '雨天移至一层大厅')
  await text(p, '已保存').waitFor()
}
async function write(p, words) {
  await body(p).click()
  await p.keyboard.press('Control+End')
  await p.keyboard.insertText(words)
  await body(p).getByText(words, { exact: false }).first().waitFor()
}
async function changeWidthMatrix(p, area, kind) {
  for (const width of widths)
    for (const dark of [false, true]) {
      await viewport(p, width, dark)
      await area(width, dark)
      const shot =
        (kind === 'members' && ((width === 1440 && !dark) || (width === 320 && dark))) ||
        (kind === 'document' && width === 390 && !dark) ||
        (kind === 'canvas' && width === 1024 && dark)
      await checkBounds(p, shot ? kind + '-' + width + (dark ? '-dark' : '-light') : undefined)
      if (kind === 'members') {
        await p.keyboard.press('Escape')
        await p.locator('.options .popover:visible').waitFor({ state: 'hidden' })
      }
    }
  await viewport(p, 1440, false)
}
async function run() {
  f = await fixture()
  urls = await linkMap(f)
  browser = await chromium.launch({ channel: process.env.ORBIT_BROWSER || 'chrome' })
  const a = await page(1440, false),
    b = await page(1024, false),
    c = await page(390, true)
  start('创建 A，修改基本信息和项目时区')
  await register(a, owner)
  await click(a, '创建项目')
  const projectA = await project(a, '开放日')
  assert.equal(
    await a
      .getByRole('navigation', { name: '工作区' })
      .getByRole('button', { name: /项目成员/ })
      .count(),
    0,
  )
  await a.goto(f.address + '/#/' + projectA + '/members')
  await urls.wait(a, '/' + projectA + '/settings/members')
  await a.locator('.setup-section .members').waitFor()
  await go(a, '任务看板')
  await go(a, '项目设置')
  await urls.wait(a, '/' + projectA + '/settings')
  const settingsURL = a.url()
  await label(a, '项目名称').fill(siteA)
  await select(a, '项目时区', 'UTC')
  await click(a, '保存更改')
  await text(a, '项目信息已保存').waitFor()
  assert.equal(a.url(), settingsURL)
  await a.reload()
  await a.locator('.setup-title').filter({ hasText: siteA }).waitFor()
  assert.equal((await a.getByRole('combobox', { name: '项目时区' }).innerText()).trim(), 'UTC')
  await viewport(a, 320, true)
  const longName = '春季开放日 · 科学馆展区来访报名与讲解预约 / FamilyTourProgram2027'
  await label(a, '项目名称').fill(longName)
  await click(a, '保存更改')
  await a.locator('.setup-title').filter({ hasText: longName }).waitFor()
  assert.equal(a.url(), settingsURL)
  await checkBounds(a)
  await inspectMenu(a, '项目时区')
  await inspectMenu(a, '选择设置分区')
  await label(a, '项目名称').fill(siteA)
  await click(a, '保存更改')
  await a.locator('.setup-title').filter({ hasText: siteA }).waitFor()
  await section(a, '成员与邀请')
  const codeA = await invite(a)
  await checkBounds(a)
  await viewport(a, 1440, false)
  start('未登录邀请，注册后核对项目，两个独立账号加入')
  for (const [p, name] of [
    [b, admin],
    [c, member],
  ]) {
    await register(p, name, f.address + '/#invite=' + codeA)
    await joinProject(p, codeA, siteA, true)
    await urls.wait(p, '/' + projectA + '/board')
    await roles(a, name).waitFor()
  }
  await click(a, '撤销邀请')
  await decision(a, '确认撤销')
  await a.locator('.invitations code').waitFor({ state: 'hidden' })
  start('创建 B，在原项目保留身份并切换')
  await menu(a)
  await click(group(a), '创建项目')
  const projectB = await project(a, siteB)
  await members(a)
  const codeB = await invite(a)
  for (const [p, who] of [
    [b, admin],
    [c, member],
  ]) {
    await joinProject(p, codeB, siteB)
    await urls.wait(p, '/' + projectB + '/board')
    await roles(a, who).waitFor()
  }
  const extra = await page(390, true, c.context())
  await extra.goto(urls.href('/' + projectB + '/board'))
  await doc(extra)
  await write(extra, '摄影组排期')
  await switchTo(a, siteA, projectA)
  await members(a)
  start('成员搜索、角色筛选及弹层尺寸')
  await label(a, '搜索成员').fill(member)
  assert.equal(await a.locator('section.person').count(), 1)
  await label(a, '搜索成员').clear()
  await select(a, '筛选角色', '成员')
  assert.equal(await a.locator('section.person').count(), 2)
  await select(a, '筛选角色', '所有角色')
  await changeWidthMatrix(
    a,
    async () => {
      await inspectMenu(a, '筛选角色')
      await roleMenu(a, admin).click()
      await button(a, '设为管理员').waitFor()
    },
    'members',
  )
  start('任免管理员，比较 A 与 B 的成员权限')
  await promote(a, admin, true)
  await switchTo(b, siteA, projectA)
  await members(b)
  assert.equal(await roleMenu(b, owner).count(), 0)
  await roleMenu(b, member).click()
  await button(b, '移除成员').waitFor()
  assert.equal(await button(b, '设为管理员').count(), 0)
  await b.keyboard.press('Escape')
  await promote(a, admin, false)
  await button(b, '生成邀请码').waitFor({ state: 'hidden' })
  await b.goto(urls.href('/' + projectA + '/settings/activity'))
  await urls.wait(b, '/' + projectA + '/settings/general')
  await b.locator('.project-form').waitFor()
  assert.equal(await b.locator('.storage').count(), 0)
  await promote(a, admin, true)
  await b.locator('.profile').getByText('管理员', { exact: false }).waitFor()
  await section(b, '成员与邀请')
  await button(b, '生成邀请码').waitFor()
  await section(b, '存储与日志')
  await b.getByRole('progressbar', { name: '文件占用' }).waitFor()
  await b.locator('.activity').first().waitFor()
  for (const width of [1440, 320]) {
    await viewport(b, width, width === 320)
    await checkBounds(b)
    const positions = await b
      .locator('.activity')
      .evaluateAll((rows) =>
        rows.map((row) => [...row.children].map((cell) => cell.getBoundingClientRect().left)),
      )
    assert.ok(positions.length > 1)
    for (const row of positions) assert.deepEqual(row, positions[0], '管理记录列起点应逐行对齐')
  }
  await viewport(b, 1024, false)
  await switchTo(b, siteB, projectB)
  await go(b, '项目设置')
  await b.locator('.project-form').waitFor()
  assert.equal(await label(b, '项目名称').count(), 0)
  await section(b, '项目成员')
  await roles(b, admin).filter({ hasText: '成员' }).waitFor()
  assert.equal(await button(b, '生成邀请码').count(), 0)
  await switchTo(b, siteA, projectA)
  start('管理员创建并指派任务，成员在线编辑')
  await click(b, '新建任务')
  const task = '核对签到台物料'
  await label(b, '任务名称').fill(task)
  await select(b, '负责人', member)
  await click(b, '创建任务')
  await b.getByPlaceholder('写下评论…').waitFor()
  assert.equal(await button(b, '切换为 Pi 助手').count(), 0)
  await click(b, '删除任务')
  await button(b, '确认删除').waitFor()
  await b.keyboard.press('Escape')
  await button(b, '确认删除').waitFor({ state: 'hidden' })
  await button(b, '删除任务').waitFor()
  await click(b, '关闭面板')
  await switchTo(c, siteA, projectA)
  await doc(c)
  await body(c).click()
  await c.keyboard.insertText(
    '# 校园开放日\n\n周六上午，志愿者在东门集合。请提前领取胸牌和对讲机，确认每组的带队人。\n\n## 来访接待\n\n- 08:30 核对预约名单\n- 09:00 开放签到\n- 10:15 分组参观展厅\n\n## 场地安排\n\n如遇下雨，签到处改在一层大厅。\n\n',
  )
  await write(c, '签到台九点开放')
  await doc(a)
  await body(a).getByText('签到台九点开放', { exact: false }).waitFor()
  await text(a, '已保存').waitFor()
  start('四档宽度亮暗主题下的文档与白板')
  await changeWidthMatrix(a, async () => body(a).waitFor(), 'document')
  await canvas(a)
  await planCanvas(a)
  await changeWidthMatrix(
    a,
    async (width) => {
      await click(a, '适应画布')
      await button(a, '便签').waitFor()
      if (width < 500) {
        await click(a, '更多工具')
        await a.locator('.extra-tools').waitFor()
        await checkBounds(a)
        await a.keyboard.press('Escape')
        await a.locator('.extra-tools').waitFor({ state: 'hidden' })
      }
    },
    'canvas',
  )
  start('原所有者确认移交，接任后双方角色更新')
  await go(a, '项目设置')
  await section(a, '项目管理')
  await viewport(a, 320, true)
  await inspectMenu(a, '选择接任人')
  await viewport(a, 1440, false)
  await select(a, '选择接任人', admin)
  await click(a, '移交')
  await decision(a, '发起交接', 'handover-request')
  await text(a, '等待确认接任').waitFor()
  await click(b, '确认接任')
  await click(b, '接任所有者')
  await decision(b, '确认接任')
  await button(b, '归档项目').waitFor()
  await button(a, '归档项目').waitFor({ state: 'hidden' })
  await section(a, '基本信息')
  await a.locator('.profile').getByText(admin, { exact: true }).waitFor()
  assert.equal(await label(a, '项目名称').count(), 0)
  start('归档、文档和白板只读、恢复')
  await click(b, '归档项目')
  await decision(b, '确认归档')
  await button(b, '恢复项目').waitFor()
  await c.locator('article .cm-content[aria-readonly=true]').first().waitFor()
  assert.equal(await body(c).getAttribute('contenteditable'), 'false')
  await checkBounds(c, 'archived-document-390-dark')
  await canvas(c, true)
  await go(c, '任务看板')
  await c.locator('.board').waitFor()
  assert.equal(await button(c, '新建任务').count(), 0)
  await click(b, '恢复项目')
  await decision(b, '确认恢复')
  await button(b, '归档项目').waitFor()
  await c.locator('.context-status').waitFor({ state: 'hidden' })
  await doc(c)
  await write(c, '，现场安排两人值班')
  await doc(a)
  await body(a).getByText('现场安排两人值班', { exact: false }).waitFor()
  start('移除仍在编辑的成员，接手未完成任务并验证 B 会话')
  const cache = await c.evaluate(
    async ([a, b]) => {
      const { user, projects } = await (await fetch('/api/me')).json()
      const { epoch, access_epoch } = projects.find((p) => p.id === Number(a))
      const key = 'orbit-files:' + user.id + ':' + a + ':' + access_epoch + ':' + epoch + ':paused'
      const chat = 'orbit-chat:' + user.id + '.' + epoch + '.' + access_epoch + ':' + a + ':draft:new'
      const comment = 'orbit-draft-' + user.id + '/projects/' + a + '/tasks/1'
      const other = 'orbit-chat:' + user.id + ':' + b + ':draft:new'
      for (const k of [chat, comment, other]) sessionStorage.setItem(k, '本地未发出')
      await new Promise((resolve, reject) => {
        const db = indexedDB.open('orbit-upload-queue', 1)
        db.onsuccess = () => {
          const tx = db.result.transaction('pending', 'readwrite')
          tx.objectStore('pending').put({ key: 'paused' }, key)
          tx.oncomplete = () => {
            db.result.close()
            resolve()
          }
          tx.onabort = () => reject(tx.error)
        }
      })
      return { chat, comment, other, key }
    },
    [projectA, projectB],
  )
  await members(b)
  await roleMenu(b, member).click()
  await click(b, '移除成员')
  await dialog(b).getByText(task, { exact: false }).first().waitFor()
  await viewport(b, 320, true)
  await inspectMenu(b, '交接给')
  await select(b, '交接给', admin)
  await checkBounds(b)
  await viewport(b, 1024, false)
  await decision(b, '确认移除', 'member-removal')
  await c.locator('.home').waitFor()
  await c.waitForFunction(
    ({ chat, comment, other, key }) =>
      new Promise((resolve) => {
        const db = indexedDB.open('orbit-upload-queue', 1)
        db.onsuccess = () => {
          const request = db.result.transaction('pending').objectStore('pending').get(key)
          request.onsuccess = () => {
            db.result.close()
            resolve(
              !request.result &&
                !sessionStorage.getItem(chat) &&
                !sessionStorage.getItem(comment) &&
                !!sessionStorage.getItem(other),
            )
          }
        }
      }),
    cache,
  )
  assert.equal(await c.locator('.entry').filter({ hasText: siteA }).count(), 0)
  await c.locator('.entry').filter({ hasText: siteB }).waitFor()
  await click(c, '加入项目')
  await label(c, '邀请码').fill(codeA)
  await dialog(c).locator('.error').waitFor()
  assert.ok(await button(dialog(c), '加入').isDisabled())
  await click(dialog(c), '取消')
  await write(extra, '，下午继续拍摄')
  await text(extra, '已保存').waitFor()
  await extra.reload()
  await body(extra).getByText('下午继续拍摄', { exact: false }).waitFor()
  await select(b, '筛选角色', '已离开')
  await b.locator('.former').filter({ hasText: member }).waitFor()
  await go(b, '任务看板')
  await b.locator('.card').filter({ hasText: task }).first().click()
  await b.getByRole('combobox', { name: '负责人' }).filter({ hasText: admin }).waitFor()
  assert.deepEqual(errors, [])
  console.log(
    'PASS 三个独立 Chrome 上下文、两个项目、跨标签移除、四档明暗布局，共 ' + captures + ' 张脱敏截图',
  )
}
try {
  await run()
} catch (e) {
  // Never print invite fragments, body text or credential fields to the report.
  let first = e.message.split('\n')[0]
  for (const token of sensitive) first = first.replaceAll(token, '[private]')
  first = first.replace(/https?:\/\/\S+/g, '[url]')
  const line = e.stack
    ?.split('\n')
    .find((line) => line.includes('project-browser.mjs:'))
    ?.match(/project-browser\.mjs:\d+:\d+/)?.[0]
  console.error('FAIL', phase, line, first)
  process.exitCode = 1
} finally {
  await browser?.close()
  await f?.cleanup()
  await rm(directory, { recursive: true, force: true })
}
