import { openLogin } from './open-login.mjs'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { chromium } from 'playwright'
import { fixture } from './fixture.mjs'
import { login } from './pi-session.mjs'
import { linkMap } from './urls.mjs'

process.env.PI_MODE = 'off'
const f = await fixture()
let browser
try {
  const credentials = { name: 'lin_xia', password: randomUUID() }
  const api = await login(f, { ...credentials, nickname: '林夏' }, 'register')
  const make = async (name) => ({ name, ...(await api('/projects', { name })) })
  const prefix =
    '市政服务中心与科技园区公共交通换乘系统无障碍改造方案——2027 年春季试点线路建设、乘客引导、站台设施维护及夜间照明优化工程监理服务采购项目第二阶段现场验收与交付记录及附件归档表（定稿）'
  const first = await make(prefix + ' · 甲标段')
  const second = await make(prefix + ' · 乙标段')
  const english = await make(
    'InternationalResearchCollaborationProgrammeAccessibilityReviewAndCrossPlatformIntegrationChecklistQ4',
  )
  const mixed = await make(
    '试点组 · 产品评审 — FitAndFinish2027 / 用户体验设计规范跨端交互及视觉验收清单 · 北区',
  )
  assert.equal(first.name.length, 100)
  assert.equal(english.name.length, 100)
  const one = await make('跨团队共建计划')
  const two = await make(one.name)
  const { user, projects } = await api('/me')
  const addTask = (project, title) =>
    api('/projects/' + project.id + '/tasks', {
      title,
      description: '',
      acceptance: '',
      due: null,
      assignee: user.id,
      key: randomUUID(),
    })
  const task = await addTask(first, '核对甲方反馈')
  await addTask(second, '核对乙方反馈')
  for (const [index, action] of ['start', 'submit', 'approve'].entries())
    await api('/projects/' + first.id + '/tasks/' + task.id + '/actions', { action, version: index + 1 })
  await api('/projects/' + two.id + '/archive', {
    version: projects.find((project) => project.id === two.id).version,
    password: credentials.password,
  })
  const urls = await linkMap(f)
  browser = await chromium.launch({ channel: process.env.ORBIT_BROWSER || 'chrome' })
  const p = await browser.newPage({
    locale: 'zh-CN',
    viewport: { width: 1280, height: 880 },
    reducedMotion: 'reduce',
  })
  p.setDefaultTimeout(7500)
  const failures = []
  p.on('pageerror', (error) => failures.push(error.message))
  const button = (name, scope = p) => scope.getByRole('button', { name, exact: true })
  const settle = () =>
    p.evaluate(async () => {
      await document.fonts.ready
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
    })
  async function checkLayout(stage) {
    await settle()
    const errors = await p.evaluate(() => {
      const bad = []
      const elements = document.querySelectorAll(
        'html,.home main,.projects article,.entry,.project-line,.project-title,.project-meta,.project-name,.project-corner,.project-switcher,.project-choices,.project-choice,.picker,.project-select,.destinations button,.completion,.materials',
      )
      for (const el of elements) {
        const b = el.getBoundingClientRect()
        if (b.width && (el.scrollWidth > el.clientWidth + 1 || b.left < -1 || b.right > innerWidth + 1))
          bad.push('水平溢出 ' + el.className)
        if (el.matches('.project-switcher') && (b.top < -1 || b.bottom > innerHeight + 1))
          bad.push('切换器超出可见区域')
        if (!el.matches('.project-line')) continue
        const title = el.querySelector('.project-name')
        const toggle = el.querySelector('.name-toggle')?.getBoundingClientRect()
        const name = title.getBoundingClientRect()
        if (
          toggle &&
          toggle.left + 1 < name.right &&
          toggle.bottom > name.top &&
          toggle.top < name.bottom
        )
          bad.push('按钮遮挡标题')
        if (
          !el.matches('.show-name') &&
          title.offsetHeight > parseFloat(getComputedStyle(title).lineHeight) + 1
        )
          bad.push('收起后名称仍然换行')
      }
      return bad
    })
    assert.deepEqual(errors, [], stage + ' · ' + p.viewportSize().width + 'px · ' + errors.join(', '))
  }
  async function reveal(scope, project) {
    const toggle = button('展开完整项目名称，项目 #' + project.id, scope)
    if (scope === menu) await toggle.press('Enter')
    else await toggle.click()
    await settle()
    const full = scope.locator('.show-name .project-name').filter({ hasText: project.name })
    assert.equal(await full.textContent(), project.name)
    assert.ok(
      await full.evaluate((el) => {
        const bounds = el.getBoundingClientRect()
        const view = el.closest('.project-choices')?.getBoundingClientRect() ?? {
          top: 0,
          bottom: innerHeight,
          height: innerHeight,
        }
        const visible =
          bounds.height > view.height || (bounds.top + 1 >= view.top && bounds.bottom <= view.bottom + 1)
        return (
          visible &&
          el.clientHeight > parseFloat(getComputedStyle(el).lineHeight) + 1 &&
          el.scrollHeight <= el.clientHeight + 1 &&
          el.scrollWidth <= el.clientWidth + 1
        )
      }),
      'expanded title must wrap and remain readable',
    )
    await checkLayout('展开项目 #' + project.id)
    await button('收起项目名称，项目 #' + project.id, scope).click()
    await toggle.waitFor()
  }
  await openLogin(p, f.address)
  await p.getByLabel('用户名', { exact: true }).fill(credentials.name)
  await p.getByLabel('密码', { exact: true }).fill(credentials.password)
  await button('登录').click()
  const directory = () => p.locator('[data-section="projects"]').click()
  await directory()
  const home = p.locator('.work-projects')
  const menu = p.getByRole('group', { name: '切换项目' })
  const picker = p.locator('.project-select .picker:visible').first()
  const openMenu = async () => {
    if (!(await picker.count())) await button('展开侧栏').first().click()
    await picker.click()
    await menu.waitFor()
    await settle()
  }
  const card = (project) => home.locator('.entry').filter({ hasText: project.name })
  const cards = home.locator('.projects article')
  const mark = (scope) =>
    scope
      .locator('.project-mark')
      .evaluate((svg) => [getComputedStyle(svg).color, svg.querySelector('.symbol').outerHTML])
  const details = (project) => card(project).locator('.materials')
  await details(mixed).getByText('1 篇文档', { exact: true }).waitFor()
  await card(mixed).click()
  await urls.wait(p, '/' + mixed.id + '/board')
  await button('打开文档', p.locator('.board-start')).click()
  await p.locator('article .cm-content').first().waitFor()
  await button('任务看板').first().click()
  await button('查看共享文件', p.locator('.board-start')).click()
  await urls.wait(p, '/' + mixed.id + '/files')
  await button('回到个人空间').click()
  await directory()
  await home.locator('.resumed').waitFor()
  assert.equal((await api('/projects/' + mixed.id + '/board')).tasks.length, 0)
  await card(first).click()
  await urls.wait(p, '/' + first.id + '/board')
  await button('回到个人空间').click()
  await directory()
  await home.locator('.resumed').waitFor()
  for (const [width, height] of [
    [1280, 880],
    [853, 480],
    [390, 790],
    [320, 720],
  ]) {
    const narrow = width < 760
    await p.setViewportSize({ width, height })
    await p.emulateMedia({ colorScheme: narrow ? 'dark' : 'light' })
    if (width === 853) {
      await button('显示设置').click()
      await button('特大').click()
      await p.keyboard.press('Escape')
    }
    await checkLayout('项目首页')
    const layout = await cards.evaluateAll((items) =>
      items.map((item) => {
        const top = item.getBoundingClientRect().top
        const mark = item.querySelector('.project-mark').getBoundingClientRect()
        const title = item.querySelector('.project-name').getBoundingClientRect()
        const details = item.querySelector('.project-meta').getBoundingClientRect()
        const summary = item.querySelector('.completion, .materials')?.getBoundingClientRect()
        const distinct =
          !summary || details.right <= summary.left + 1 || details.bottom <= summary.top + 1
        const bottom = Math.max(details.bottom, summary?.bottom || 0)
        const space = item.getBoundingClientRect().bottom - bottom
        return {
          top,
          space,
          stacked: mark.bottom <= title.top + 1 && title.bottom <= details.top + 1 && distinct,
        }
      }),
    )
    assert.equal(
      layout.filter((c) => c.top === layout[0].top).length,
      width === 1280 ? 3 : narrow ? 1 : 2,
    )
    assert.ok(
      layout.every((c) => c.stacked),
      'cover, name, role and statistics must not overlap',
    )
    assert.ok(
      layout.every((c) => c.space >= 0 && c.space < 84),
      'no stretched card or clipped footer',
    )
    assert.equal(await cards.locator('.destinations').count(), 0)
    assert.equal(await cards.locator('.project-actions > button').count(), await cards.count())
    const trigger = button('项目操作，项目 #' + first.id, home)
    await trigger.press('Enter')
    const actions = home.getByRole('group', { name: '项目操作' })
    await actions.waitFor()
    assert.equal(await actions.getByRole('button').count(), 5)
    await checkLayout('项目操作')
    await p.keyboard.press('Escape')
    await actions.waitFor({ state: 'detached' })
    assert.ok(await trigger.evaluate((el) => document.activeElement === el))
    await card(first).getByText('已完成 1 / 1').waitFor()
    await card(second).getByText('已完成 0 / 1').waitFor()
    assert.equal(await card(english).getByRole('progressbar').count(), 0)
    assert.equal(await details(english).getByRole('button').count(), 0)
    assert.equal(await details(english).locator('span').count(), 1)
    assert.equal(await home.getByRole('progressbar').count(), 2)
    for (const item of [first, second, english, mixed]) {
      const tail = card(item).locator('.name-tail')
      assert.ok((await tail.innerText()).endsWith(item.name.slice(-3)))
      assert.ok(
        await tail.evaluate(
          (el) => el.getBoundingClientRect().right <= el.parentElement.getBoundingClientRect().right + 1,
        ),
      )
    }
    for (const item of [one, two]) await home.getByText('项目 #' + item.id, { exact: true }).waitFor()
    await reveal(home, first)
    await reveal(home, english)
    const search = home.getByRole('searchbox')
    await search.fill('乙标段')
    await settle()
    assert.equal(await home.locator('.entry').count(), 1)
    assert.equal(await card(second).count(), 1)
    await search.fill('#' + two.id)
    await settle()
    assert.equal(await home.locator('.entry').count(), 1)
    assert.equal(
      await card(two)
        .getByText('项目 #' + two.id, { exact: true })
        .count(),
      1,
    )
    await checkLayout('按编号搜索')
    await search.press('Escape')
    const expectedMark = await mark(card(first))
    await card(first).click()
    await urls.wait(p, '/' + first.id + '/board')
    await p.locator('.board').waitFor()
    await openMenu()
    await checkLayout('切换项目')
    const current = menu.locator('[aria-current=true]')
    assert.equal(await current.getAttribute('aria-label'), first.name)
    assert.deepEqual(await mark(current), expectedMark)
    await reveal(menu, english)
    await p.keyboard.press('Escape')
    await menu.waitFor({ state: 'hidden' })
    assert.ok(await picker.evaluate((el) => el === document.activeElement))
    await openMenu()
    await button(two.name + '，项目 #' + two.id, menu).click()
    await urls.wait(p, '/' + two.id + '/board')
    await p.locator('.board').waitFor()
    await openMenu()
    assert.ok((await picker.innerText()).includes('#' + two.id))
    await menu.locator('[aria-current=true]').getByText('已归档 · 只读').waitFor()
    assert.equal(
      await menu.locator('[aria-current=true]').getAttribute('aria-label'),
      two.name + '，项目 #' + two.id,
    )
    await button(first.name, menu).click()
    await urls.wait(p, '/' + first.id + '/board')
    await p.locator('.board').waitFor()
    await openMenu()
    await button('我的项目', menu).click()
    await home.locator('.resumed').waitFor()
    console.log('PASS long and duplicate project names, home and switcher at ' + width + 'px')
  }
  assert.deepEqual(failures, [])
} finally {
  await browser?.close()
  await f.cleanup()
}
