import { openLogin } from './open-login.mjs'
import { select } from './select.mjs'
import { linkMap } from './urls.mjs'
import { fixture } from './fixture.mjs'
import { homeAccount } from './home-actions.mjs'
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { hashPassword } from '../apps/api/src/password.ts'
mkdirSync('test-results/visual', { recursive: true })
import { intercept, configure } from './upstream.mjs'
process.env.PI_MODE = 'off'
const stub = intercept()
const adminPassword = randomUUID()
process.env.ORBIT_ADMIN_PASSWORD_HASH = await hashPassword(adminPassword)
const f = await fixture()
let browser, a, b
const errors = []
const shot = (p, name) =>
  p.screenshot({ path: 'test-results/visual' + '/' + name + '.png', animations: 'disabled' })
const btn = (p, name) => p.getByRole('button', { name, exact: true }).first()
const click = (p, name) => btn(p, name).click()
async function page() {
  const p = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1440, height: 900 } })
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
async function themeSwitch() {
  const p = await page()
  const palette = (expected) =>
    p.waitForFunction(
      (mode) => getComputedStyle(document.documentElement).colorScheme === mode,
      expected,
    )
  await p.emulateMedia({ colorScheme: 'dark' })
  await palette('dark')
  await click(p, '注册账号')
  await p.locator('#username').fill(loginName(names[0]))
  await btn(p, '切换到浅色模式').press('Enter')
  await palette('light')
  assert.equal(await p.locator('#username').inputValue(), loginName(names[0]))
  await p.reload()
  await btn(p, '切换到深色模式').waitFor()
  await palette('light')
  await click(p, '切换到深色模式')
  await p.emulateMedia({ colorScheme: 'light' })
  await palette('dark')
  await p.close()
}
async function taskFlow() {
  a = await page()
  b = await page()
  await shot(a, 'auth')
  await Promise.all([auth(a, names[0], true), auth(b, names[1], true)])
  await click(a, '创建项目')
  await a.getByLabel('项目名称', { exact: true }).fill('校园开放日网站')
  await click(a, '创建')
  await a.locator('.board').waitFor()
  await shot(a, 'empty')

  async function grid(name, widths = [1440, 1280, 1024, 390, 320]) {
    for (const width of widths)
      for (const colorScheme of process.env.FAST ? ['light'] : ['light', 'dark']) {
        await a.setViewportSize({ width, height: width < 500 ? 800 : 900 })
        await a.emulateMedia({ colorScheme, reducedMotion: 'reduce' })
        await a.waitForTimeout(100)
        const spills = await a.evaluate(() =>
          [...document.querySelectorAll('.bar,.card,.detail,.admin main,.pages,.composer')]
            .filter((e) => e.clientWidth && e.scrollWidth > e.clientWidth + 1)
            .map((e) => e.className),
        )
        assert.deepEqual(spills, [], name + ' ' + width + ' ' + colorScheme + ' ' + spills.join(' '))
        if (name === 'task' && width === 1280) {
          const bounds = await a.locator('.lanes').boundingBox()
          const last = await a.locator('.lane.review').boundingBox()
          assert.ok(
            Math.abs(bounds.x + bounds.width - last.x - last.width) < 1,
            'fit three full lanes beside the task inspector',
          )
          assert.ok(await a.getByRole('button', { name: '显示已完成列' }).isVisible())
        }
        await shot(a, name + '-' + width + '-' + colorScheme)
      }
    await a.setViewportSize({ width: 1440, height: 900 })
    await a.emulateMedia({ colorScheme: 'light' })
  }
  if (!process.env.FAST) await grid('empty')
  await a.getByRole('button', { name: /查看项目成员/ }).click()
  await click(a, '生成邀请码')
  await click(b, '加入项目')
  await b.getByLabel('邀请码', { exact: true }).fill(await a.locator('code').first().innerText())
  await click(b, '加入')
  await b.locator('.board').waitFor()
  await click(a, '任务看板')

  const tasks = [
    '更新首页文案',
    '校对志愿者招募文案',
    '筹备校友分享会',
    '核对媒体邀请名单',
    '复核外场导视',
    '照片授权登记',
    '测试车辆预约',
    '礼品发放确认',
    '联系志愿者确认讲解时间',
    '设计活动海报与宣传册',
    '整理交通路线与停车指南',
    '更新报名表的字段校验',
    '确认现场摄影的授权范围',
    '校对院系介绍',
    '新增校园地图图例',
    '测试移动端报名流程',
    '整理开放日导览手册',
    '发布活动预告',
    '核对入校预约名单',
    '提交第二版场地规划',
    '汇总志愿者排班',
    '确认演讲嘉宾与活动顺序',
    '更新访客通行规则',
    '收集开放日反馈',
    '导入各学院场馆开放时间',
    '确认校车线路',
    '协调展位物料',
    '整理参观须知',
    '完善雨天备用方案',
    '走查行政楼无障碍通道',
    '准备候场区引导牌',
    '检查移动端导航在超长中文标题和不同字号下的换行、布局及键盘焦点顺序',
  ]
  const p = (await f.db.query('select id from projects order by id')).rows[0].id
  await configure(f.db, p)
  const members = await f.db.query(
    'SELECT uid AS id FROM project_members JOIN projects ON project=id WHERE project=$1 ORDER BY (uid=owner) DESC',
    [p],
  )
  const post = async (path, body) => {
    const res = await a.request.post(f.address + '/api/projects/' + p + path, {
      headers: { origin: f.address, 'x-orbit': '1' },
      data: body,
    })
    assert.equal(res.status(), 200)
    return res.json()
  }
  for (const [i, title] of tasks.entries()) {
    const state = i % 4
    const due = new Date(Date.now() + ((i % 8) - 1) * 86400000).toISOString().slice(0, 10)
    const task = await post('/tasks', {
      title,
      description:
        i === 28
          ? '核对室外活动的室内替代场地，更新访客手册和志愿者指引。'
          : i % 3 === 2
            ? '同步更新志愿者手册，确认现场安排。'
            : '',
      assignee: members.rows[state === 0 ? 1 : 0].id,
      key: crypto.randomUUID(),
      due,
      acceptance: i === 28 ? '每场活动都有备用地点，访客可从手机端查到变更后的路线。' : '',
    })
    for (let j = 0; j < state; j++)
      await post('/tasks/' + task.id + '/actions', {
        version: j + 1,
        action: ['start', 'submit', 'approve'][j],
      })
  }
  await a.locator('.lane.done .card').first().getByText(tasks.at(-1)).waitFor()

  const first = Number(await a.locator('.lane.todo .card').first().getAttribute('data-task-id'))
  await b.request.post(f.address + '/api/projects/' + p + '/tasks/' + first + '/comments', {
    headers: { origin: f.address, 'x-orbit': '1' },
    data: { key: randomUUID(), body: '报告厅已确认，南门的指示牌需要一起更新。' },
  })
  await a.locator('.lane.todo .card .lucide-message-square').first().waitFor()
  await a.mouse.move(1, 1)
  await grid('board', process.env.FAST ? [1440] : undefined)
  if (!process.env.FAST) {
    await click(a, '视图选项')
    const group = a.getByRole('group', { name: '看板布局' })
    const choice = group.getByRole('button', { name: '卡片' })
    const listView = group.getByRole('button', { name: '清单' })
    const segmentBounds = await group.boundingBox()
    assert.equal(await choice.getAttribute('aria-pressed'), 'true')
    await listView.click()
    assert.equal(await listView.getAttribute('aria-pressed'), 'true')
    await choice.hover()
    const shadow = (btn) => btn.evaluate((el) => getComputedStyle(el).boxShadow)
    assert.notEqual(await shadow(choice), await shadow(listView))
    await choice.click()
    await a.mouse.move(1, 1)
    assert.equal(await choice.getAttribute('aria-pressed'), 'true')
    assert.notEqual(await shadow(choice), await shadow(listView))
    assert.deepEqual(await group.boundingBox(), segmentBounds)
    await a.keyboard.press('Shift+Tab')
    assert.ok(
      await listView.evaluate(
        (el) => el.matches(':focus-visible') && getComputedStyle(el).outlineStyle === 'solid',
      ),
    )
    await shot(a, 'layout-keyboard-1440-light')
    await a.emulateMedia({ colorScheme: 'dark' })
    await shot(a, 'layout-keyboard-1440-dark')
    await a.emulateMedia({ colorScheme: 'light' })
    await click(a, '显示描述')
    await a.keyboard.press('Escape')
    await a.mouse.move(1, 1)
    await grid('tiles', [1440, 1024, 390, 320])
    await click(a, '视图选项')
    await click(a, '显示描述')
    await a.keyboard.press('Escape')
  }
  const x = async () => (await a.locator('.card').first().boundingBox()).x
  const firstX = await x()
  console.log('x before', firstX)
  await a.locator('.card').first().click()
  await a.locator('.comment').first().waitFor()
  await a.waitForTimeout(260)
  assert.equal(await x(), firstX)
  console.log('x after', await x())
  await grid('task', process.env.FAST ? [390, 320] : undefined)
  await click(a, '关闭面板')
  const doc = await post('/resources', {
    name: '开放日执行手册',
    kind: 'doc',
    key: randomUUID(),
    content:
      '# 校园开放日执行手册\n\n12 月 28 日，我们将在南门迎接首批访客。签到、场馆参观和院系交流由各组志愿者接力完成。\n\n## 当天安排\n\n- **08:30** 志愿者集合，领取工作牌和分区地图\n- **09:00** 南门开放，访客凭预约码入场\n- **10:15** 第一场院系分享会开始\n\n## 场地与动线\n\n入校后沿主路向北，经过图书馆到达报告厅。请提前核对校车班次和接驳点，确保不同场次的访客能错峰抵达。\n\n> 如遇降雨，室外讲解移至报告厅，南门同步更新指引。\n\n## 发布前检查\n\n- #29 完善雨天备用方案\n- #30 走查行政楼无障碍通道\n- #31 准备候场区引导牌\n',
  })
  const nextProject = { name: '秋季招新与社团活动策划 · 媒体与设计小组' }
  const other = await a.request.post(f.address + '/api/projects', {
    headers: { origin: f.address, 'x-orbit': '1' },
    data: nextProject,
  })
  assert.ok(other.ok())
  const destination = (await other.json()).id
  await configure(f.db, destination)
  const manual = '/' + p + '/doc/' + doc.id
  const urls = await linkMap(f)
  await a.goto(urls.href(manual))
  await a.reload()
  await a
    .locator('.cm-content')
    .getByText(/领取工作牌/)
    .first()
    .waitFor()
  await a.getByText('已保存', { exact: true }).waitFor()
  await urls.wait(a, manual)
  await a.setViewportSize({ width: 1280, height: 900 })
  await click(a, 'Pi 助手')
  await a.getByLabel('选择模型').waitFor()
  await a.waitForTimeout(200)
  const projectType = (selector) =>
    a.locator(selector).evaluate((el) => {
      const style = getComputedStyle(el)
      return [style.fontFamily, style.fontSize, style.fontWeight, style.lineHeight]
    })
  const projectFont = await projectType('.team-bar .picker .project-name')
  assert.equal(projectFont[2], '400')
  assert.deepEqual(await projectType('.current-project span'), projectFont)
  await shot(a, 'start-1280-light')
  const reader = urls.path(a.url())
  await click(a, '展开对话')
  await a.locator('.assistant.full .composer').waitFor()
  await a.waitForTimeout(220)
  await a.mouse.move(1, 1)
  assert.deepEqual(await projectType('.chat-heading .picker .project-name'), projectFont)
  assert.equal(await a.locator('.project-select').count(), 1)
  await shot(a, 'start-full-1280-light')
  for (const width of [390, 320]) {
    await a.setViewportSize({ width, height: 800 })
    await a.emulateMedia({ colorScheme: width === 320 ? 'dark' : 'light' })
    await a.waitForTimeout(100)
    for (const selector of ['.bar', '.chat-heading', '.options', '.options .scope']) {
      assert.ok(
        await a.locator(selector).evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
        selector,
      )
    }
    assert.ok(
      await a.locator('.chat-heading .project-name').evaluate((el) => el.scrollWidth <= el.clientWidth),
    )
    await shot(a, 'start-full-' + width + (width === 320 ? '-dark' : '-light'))
  }
  await a.setViewportSize({ width: 1280, height: 900 })
  await a.emulateMedia({ colorScheme: 'light' })
  const top = a.locator('.chat-heading .picker')
  const initial = await a.locator('.composer').boundingBox()
  assert.ok((await top.boundingBox()).y < initial.y)
  const scopeBox = await a.locator('.options .scope').boundingBox()
  assert.ok(scopeBox.y > initial.y && scopeBox.x < initial.x + 60)
  await select(a, '资料范围', '仅消息与附件')
  assert.equal(await a.locator('.suggest').count(), 0)
  await select(a, '资料范围', '任务、文档与白板')
  assert.equal(await a.locator('.suggest button').count(), 2)
  const rows = await f.db.query('SELECT count(*) AS n FROM ai_calls')
  await a.locator('.suggest button').filter({ hasText: '整理项目进展' }).click()
  assert.match(await a.getByLabel('发消息').inputValue(), /按负责人/)
  assert.equal((await f.db.query('SELECT count(*) AS n FROM ai_calls')).rows[0].n, rows.rows[0].n)
  const draft = await a.getByLabel('发消息').inputValue()
  const sendButton = a.locator('.composer .options').getByRole('button', { name: '发送', exact: true })
  await sendButton.waitFor()
  assert.deepEqual(await a.locator('.composer').boundingBox(), initial)
  await select(a, '资料范围', '项目资料及评论')
  assert.deepEqual(await a.locator('.composer').boundingBox(), initial)
  assert.equal(await sendButton.isEnabled(), true)
  await select(a, '资料范围', '任务、文档与白板')
  await click(a, '添加来源')
  await a.locator('.pick-list button').first().click()
  await a.locator('.composer .attachments button').first().waitFor()
  assert.equal(await sendButton.isVisible(), true)
  assert.equal(await a.locator('.composer .consent').count(), 0)
  await top.click()
  await a.locator('.chat-heading .popover').getByText(nextProject.name).click()
  await urls.wait(a, '/' + destination + '/pi')
  await a.locator('.suggest button').first().waitFor()
  assert.equal(await a.getByLabel('发消息').inputValue(), '')
  assert.equal(await a.locator('.composer .attachments button,.answer').count(), 0)
  await a.setViewportSize({ width: 320, height: 800 })
  await top.click()
  const menu = a.locator('.chat-heading .popover')
  // ProjectName measures the newly opened menu in a ResizeObserver.
  const reveal = menu.getByRole('button', {
    name: '展开完整项目名称，项目 #' + destination,
    exact: true,
  })
  await reveal.waitFor()
  const bounds = await menu.boundingBox()
  assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 320)
  const title = menu.getByText(nextProject.name, { exact: true })
  assert.ok(await title.evaluate((el) => el.scrollWidth <= el.clientWidth))
  await a.mouse.move(1, 1)
  await shot(a, 'switch-320-light')
  await reveal.press('Enter')
  await menu.getByRole('button', { name: '收起项目名称，项目 #' + destination, exact: true }).waitFor()
  assert.ok(
    await title.evaluate(
      (el) =>
        el.scrollWidth <= el.clientWidth &&
        el.scrollHeight <= el.clientHeight &&
        el.clientHeight > parseFloat(getComputedStyle(el).lineHeight),
    ),
    'The full project name must wrap without clipping at 320px',
  )
  await a.keyboard.press('Escape')
  await menu.waitFor({ state: 'hidden' })
  await a.setViewportSize({ width: 1280, height: 900 })
  await a.getByLabel('发消息').fill('另一份本地草稿')
  await a.goBack()
  await a.locator('.assistant.full .composer').waitFor()
  await urls.wait(a, '/' + p + '/pi')
  await a.locator('.composer .options .send-prompt:enabled').waitFor()
  assert.equal(await a.getByLabel('发消息').inputValue(), draft)
  assert.equal(await top.innerText(), '校园开放日网站')
  await a.getByLabel('发消息').fill('')
  await a.goBack()
  await a.locator('.inspector .composer').waitFor()
  await urls.wait(a, reader)
  stub.respond(() => ({
    text: '还有两项需要确认。\n\n- **#29 雨天方案**  报告厅已确认，南门的指示牌还需要更新。\n- **#31 候场区引导牌**  正在等待验收，可以和南门指引一起核对。',
  }))
  await a.getByLabel('发消息').fill('发布前还有哪些现场事项要确认？')
  await sendButton.waitFor()
  assert.equal(await a.locator('.composer .consent').count(), 0)
  assert.match(
    await a.getByLabel('选择模型').evaluate((el) => el.title || el.dataset.tip),
    /protocol\.orbit\.test/,
  )
  await a.mouse.move(1, 1)
  await a
    .locator('.composer')
    .screenshot({ path: 'test-results/visual/composer-first-send.png', animations: 'disabled' })
  await sendButton.click()
  await click(a, '确认并发送')
  await a.locator('.answer .deliver').waitFor()
  await a.waitForTimeout(260)
  await grid('writing', process.env.FAST ? [1280] : [1280, 1440, 1024, 390, 320])
  await click(a, '展开对话')
  await a.locator('.assistant.full .answer').waitFor()
  await a.locator('.topic').waitFor()
  await a.mouse.move(1, 1)
  await a.waitForTimeout(180)
  await shot(a, 'topic-1440-light')
  await a.goBack()
  await a.locator('.inspector .composer').waitFor()
  await a.getByLabel('发消息').fill('把这两项整理成检查清单')
  for (const width of [1280, 390, 320]) {
    await a.setViewportSize({ width, height: width < 500 ? 800 : 900 })
    await a.emulateMedia({ colorScheme: width === 320 ? 'dark' : 'light' })
    await a.waitForTimeout(130)
    const footer = a.locator('.composer .options')
    assert.ok(await footer.evaluate((el) => el.scrollWidth <= el.clientWidth))
    const scope = a.locator('.composer .options .scope')
    assert.equal(await scope.evaluate((el) => el.scrollWidth <= el.clientWidth), true)
    await a
      .locator('.composer')
      .screenshot({ path: 'test-results/visual/composer-' + width + '.png', animations: 'disabled' })
    const message = a.getByLabel('发消息')
    const firstLine = await message.inputValue()
    const one = await message.boundingBox()
    assert.equal(one.height, 44)
    const location = await message.evaluate((el) => {
      const rect = el.getBoundingClientRect()
      const style = getComputedStyle(el)
      const button = el.parentElement.querySelector('.attach').getBoundingClientRect()
      return {
        x:
          rect.x +
          parseFloat(style.paddingLeft) +
          parseFloat(style.fontSize) / 2 -
          button.x -
          button.width / 2,
        y: parseFloat(style.paddingTop) + parseFloat(style.borderTopWidth),
      }
    })
    assert.ok(Math.abs(location.x) < 1 && location.y === 10)

    await message.press('Shift+Enter')
    await message.pressSequentially('Pi')
    await a.keyboard.insertText('，请按负责人分组。')
    assert.equal(await message.inputValue(), firstLine + '\nPi，请按负责人分组。')
    const two = await message.boundingBox()
    assert.equal(two.height - one.height, 24)
    await a.locator('.composer').screenshot({
      path: 'test-results/visual/composer-lines-' + width + '.png',
      animations: 'disabled',
    })
    await message.fill(firstLine)
  }
  await a.getByLabel('发消息').fill('')
  await a.setViewportSize({ width: 1280, height: 900 })
  await a.emulateMedia({ colorScheme: 'light' })
  await click(a, '关闭面板')
  await a.locator('.inspector').waitFor({ state: 'hidden' })
  await grid('reading', process.env.FAST ? [1280] : undefined)
  const admin = await page()
  await auth(admin, 'admin')
  await homeAccount(admin, '平台管理')
  a = admin
  await a.locator('.overview-state strong').first().waitFor()
  await select(a, '统计时间', '近 7 天')
  const {
    rows: [totals],
  } = await f.db.query('SELECT count(*)::int AS tasks FROM tasks WHERE deleted IS NULL')
  assert.equal(await a.locator('.metrics section').count(), 4)
  await a
    .locator('.metrics section')
    .filter({ hasText: '任务总数' })
    .getByText(String(totals.tasks), { exact: true })
    .first()
    .waitFor()
  assert.equal(await btn(a, '模型管理').count(), 0)
  await grid('dashboard', process.env.FAST ? [1440] : undefined)
  assert.deepEqual(errors, [])
  console.log('PASS 32 tasks, blank board, task, writing with Pi, document and dashboard')
}
try {
  browser = await chromium.launch({ channel: process.env.ORBIT_BROWSER || 'chrome' })
  await themeSwitch()
  await taskFlow()
} finally {
  await browser?.close()
  stub.reset()
  await f.cleanup()
}
