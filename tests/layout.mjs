import { openDocument } from './open-document.mjs'
import assert from 'node:assert/strict'
import { checkCards, checkMenu, checkCanvasTools } from './surfaces.mjs'
import { select } from './select.mjs'
export async function layouts({ a, b, f, click, shot }) {
  // Populate through the same task API, including transitions; no data in the developer DB.
  const tasks = [
    '打印临时通行证',
    '核对讲座嘉宾名单',
    '和校车司机确认每一站的预计到达时间及备用线路',
    '更新网页地图',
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
      description: i % 3 === 2 ? '同步更新志愿者手册，确认现场安排。' : '',
      assignee: members.rows[state === 0 ? 1 : 0].id,
      key: crypto.randomUUID(),
      due,
    })
    for (let j = 0; j < state; j++)
      await post('/tasks/' + task.id + '/actions', {
        version: j + 1,
        action: ['start', 'submit', 'approve'][j],
      })
  }
  await a.locator('.lane.done .card').first().getByText(tasks.at(-1)).waitFor()
  await a.setViewportSize({ width: 1440, height: 900 })
  await a.waitForFunction(() => {
    const cards = [...document.querySelectorAll('.card')]
    return cards.length === 32 && new Set(cards.map((e) => e.dataset.taskId)).size === 32
  })
  await a.mouse.move(1, 1)
  await checkCards(a)
  const movable = a.locator('.lane.doing .card')
  const ids = () => movable.evaluateAll((list) => list.map((el) => el.dataset.taskId))
  const order = await ids()
  const target = await movable.nth(1).boundingBox()
  await movable.first().dragTo(movable.nth(1), { targetPosition: { x: 30, y: target.height - 5 } })
  assert.deepEqual(await ids(), [order[1], order[0], ...order.slice(2)])
  await movable.nth(1).press('Alt+ArrowUp')
  assert.deepEqual(await ids(), order)
  await a.locator('.lane.review .card').first().dragTo(movable.first())
  await a.getByPlaceholder('退回原因').waitFor()
  await click(a, '关闭面板')
  await a.locator('.inspector').waitFor({ state: 'hidden' })
  const x = async () => (await a.locator('.card').first().boundingBox()).x
  const start = await x()
  await a.locator('.card').first().click()
  await a.locator('.detail').waitFor()
  assert.equal(await x(), start)
  const owner = a.locator('.detail').getByRole('combobox', { name: '负责人', exact: true })
  const original = await owner.innerText()
  await a.route(
    '**/api/projects/*/tasks/*',
    async (r) => {
      if (r.request().method() !== 'PATCH') return r.continue()
      await new Promise((resolve) => setTimeout(resolve, 200))
      await r.fulfill({ status: 503, json: { message: '模拟保存失败' } })
    },
    { times: 1 },
  )
  await select(a, '负责人', '林夏 · @lin_xia')
  await a.locator('.detail .error').waitFor()
  assert.equal(await owner.innerText(), original)
  await click(a, '重试')
  await click(a, '撤销')
  await a.waitForFunction(
    (v) =>
      document.querySelector('.detail [role=combobox]').innerText === v &&
      !document.querySelector('.detail [role=combobox]').disabled,
    original,
  )
  const date = a.locator('.detail input[type=date]')
  const oldDate = await date.inputValue()
  await date.fill('2027-01-14')
  await click(a, '撤销')
  await a.waitForFunction(
    (v) =>
      document.querySelector('.detail input[type=date]').value === v &&
      !document.querySelector('.detail input[type=date]').disabled,
    oldDate,
  )
  const separator = a.getByRole('separator', { name: '调整面板宽度' })
  const paneWidth = () => a.locator('.inspector').evaluate((el) => el.clientWidth)
  const wideWidth = await paneWidth()
  await a.setViewportSize({ width: 1280, height: 900 })
  // The viewport can change before Vue handles resize. Wait for the narrower
  // panel and its handle to agree before measuring the drag start.
  await a.waitForFunction((wide) => {
    const size = document.querySelector('.inspector')?.clientWidth
    const value = document.querySelector('.pane-divider')?.getAttribute('aria-valuenow')
    return size > 0 && size < wide && size === Number(value)
  }, wideWidth)
  assert.equal(await x(), start, 'first task stays anchored on laptops')
  const openingWidth = await paneWidth()
  const grip = await separator.boundingBox()
  await a.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2)
  await a.mouse.down()
  await a.mouse.move(grip.x + grip.width / 2 - 96, grip.y + grip.height / 2, { steps: 8 })
  await a.mouse.up()
  assert.equal(await paneWidth(), openingWidth + 96)
  await separator.press('ArrowRight')
  assert.equal(await paneWidth(), openingWidth + 72)
  await separator.dblclick()
  assert.equal(await paneWidth(), openingWidth)
  await a.setViewportSize({ width: 1024, height: 900 })
  await a.locator('.rail').waitFor()
  const grid = a.locator('.lanes')
  const endOfSecond = await a.locator('.lane.doing').boundingBox()
  const view = await grid.boundingBox()
  assert.ok(Math.abs(view.x + view.width - endOfSecond.x - endOfSecond.width) < 1)
  await click(a, '显示待验收列')
  await a.waitForFunction(() => document.querySelector('.lanes').scrollLeft > 200)
  await click(a, '显示待处理列')
  await a.waitForFunction(() => document.querySelector('.lanes').scrollLeft === 0)
  await a.setViewportSize({ width: 1280, height: 900 })
  await click(a, '显示已完成列')
  await a.waitForFunction(() => document.querySelector('.lanes').scrollLeft > 120)
  await click(a, '显示待处理列')
  await a.waitForFunction(() => document.querySelector('.lanes').scrollLeft === 0)
  await click(a, '切换为 Pi 助手')
  await a.locator('.composer .attachments button').waitFor()
  assert.equal(await a.locator('.workspace').getAttribute('inert'), null)
  await a.getByLabel('发消息').fill('保留这段未发送的草稿')
  await separator.press('ArrowLeft')
  await a.setViewportSize({ width: 390, height: 800 })
  await separator.waitFor({ state: 'detached' })
  await a.setViewportSize({ width: 1280, height: 900 })
  await separator.waitFor()
  assert.equal(await paneWidth(), openingWidth + 24)
  assert.equal(await a.getByLabel('发消息').inputValue(), '保留这段未发送的草稿')
  await a.getByLabel('发消息').fill('')
  await separator.press('Enter')
  console.log('PASS panel drag, keyboard, reset, two-column navigation and responsive Pi draft')
  await click(a, '关闭面板')
  await a.locator('.inspector').waitFor({ state: 'hidden' })
  const requests = []
  const watch = (req) => requests.push(new URL(req.url()).pathname + new URL(req.url()).search)
  a.on('request', watch)
  const other = await a.locator('.card').nth(1).getAttribute('data-task-id')
  await b.request.post(f.address + '/api/projects/' + p + '/tasks/' + other + '/comments', {
    headers: { origin: f.address, 'x-orbit': '1' },
    data: { body: '请核对', key: crypto.randomUUID() },
  })
  await a.locator('[data-task-id="' + other + '"] .lucide-message-square').waitFor()
  assert.equal(requests.filter((r) => /\/board$|\/tasks\/\d+$/.test(r)).length, 0)
  a.off('request', watch)
  for (const width of [1440, 1280, 1024, 768, 390, 320]) {
    await a.setViewportSize({ width, height: width < 500 ? 800 : 900 })
    for (const colorScheme of ['light', 'dark']) {
      await a.emulateMedia({ colorScheme, reducedMotion: width === 320 ? 'reduce' : 'no-preference' })
      await a.waitForTimeout(260)
      await checkCards(a)
      const spills = await a.evaluate(() =>
        [...document.querySelectorAll('.bar,.lane.selected,.card')]
          .filter((e) => e.offsetWidth && e.scrollWidth > e.clientWidth + 1)
          .map((e) => [e.className, e.clientWidth, e.scrollWidth, e.textContent.slice(0, 50)]),
      )
      if (spills.length) console.log('overflow', spills)
      assert.ok(
        await a.evaluate(
          () =>
            document.documentElement.scrollWidth <= innerWidth &&
            [...document.querySelectorAll('.bar,.lane.selected,.card')].every(
              (e) => !e.offsetWidth || e.scrollWidth <= e.clientWidth + 1,
            ),
        ),
        'overflow ' + width,
      )
      await shot(a, 'board-' + width + '-' + colorScheme)
    }
  }
  const trigger = a.getByRole('button', { name: '视图选项', exact: true })
  const focused = () => a.evaluate(() => document.activeElement.textContent.trim())
  await trigger.press('ArrowDown')
  assert.equal(await focused(), '搜索任务')
  await a.keyboard.press('End')
  assert.equal(await focused(), '显示编号')
  const sort = a.getByRole('combobox', { name: '任务排序' })
  await sort.press('ArrowDown')
  await a.keyboard.press('End')
  assert.equal(await sort.getAttribute('aria-expanded'), 'true')
  await a.keyboard.press('Escape')
  assert.equal(await sort.getAttribute('aria-expanded'), 'false')
  assert.equal(await a.locator('.display-settings').isVisible(), true)
  await a.keyboard.press('Escape')
  assert.ok(await trigger.evaluate((el) => el === document.activeElement))
  await click(a, '视图选项')
  assert.equal(await a.locator('.card .task-id').count(), 0)
  await click(a, '显示编号')
  assert.equal(
    await a.getByRole('button', { name: '卡片', exact: true }).getAttribute('aria-pressed'),
    'true',
  )
  await click(a, '显示描述')
  await a.getByRole('combobox', { name: '任务排序' }).click()
  await checkMenu(a.getByRole('listbox'))
  await shot(a, 'sort-320')
  await a.getByRole('option', { name: '截止日期' }).click()
  const menuBounds = await a.locator('.display-settings').boundingBox()
  assert.ok(menuBounds.x >= 0 && menuBounds.x + menuBounds.width <= 320)
  await shot(a, 'view-320')
  await a.keyboard.press('Escape')
  await a.locator('.display-settings').waitFor({ state: 'detached' })
  await a.locator('.tiles .lane.selected .card').first().waitFor()
  await click(a, '视图选项')
  await click(a, '清单')
  await a.locator('.board:not(.tiles)').waitFor()
  await click(a, '卡片')
  await click(a, '显示编号')
  await click(a, '显示描述')
  await select(a, '任务排序', '自定义顺序')
  await a.keyboard.press('Escape')
  await click(a, '视图选项')
  await click(a, '搜索任务')
  await a.locator('input.query').fill('#1')
  await a.locator('.task-id').filter({ hasText: /^#1$/ }).first().waitFor()
  assert.equal(await a.locator('.card').count(), 1)
  await click(a, '关闭搜索')
  await click(a, '新建任务')
  await shot(a, 'dialog-320')
  await a.keyboard.press('Escape')
  await a.locator('dialog').waitFor({ state: 'detached' })
  await click(a, '展开侧栏')
  await shot(a, 'nav-320')
  await openDocument(a, '项目进展报告')
  await a.locator('.cm-content').waitFor()
  await shot(a, 'doc-320')
  await click(a, '更多')
  await click(a, 'Markdown 源码')
  await a.locator('article').getByText('项目进展报告').first().waitFor()
  await click(a, '返回正文')
  await select(a, '切换资源', '项目说明')
  await a.locator('.cm-content').getByText('验收标准', { exact: false }).first().waitFor()
  await a.setViewportSize({ width: 390, height: 844 })
  await click(a, '展开侧栏')
  await click(a, '在线白板')
  await a.locator('.note-link').waitFor()
  await a.waitForTimeout(400)
  await shot(a, 'canvas-390')

  await click(a, '适应画布')
  await a.keyboard.press('Control+k')
  await a.locator('dialog input').fill('完善校园地图入口')
  await a.locator('dialog [role=option]').filter({ hasText: '灵感白板' }).first().click()
  const priorZoom = await a.locator('.zoom button').nth(1).innerText()
  await checkCanvasTools(a)
  await click(a, '填充颜色')
  await checkMenu(a.locator('.color-options'))
  await shot(a, 'canvas-colors-390')
  await a.keyboard.press('Escape')
  const moreTools = a.getByRole('button', { name: '更多工具', exact: true })
  await moreTools.press('ArrowUp')
  assert.equal(await focused(), '连线', 'disabled redo is skipped')
  await a.keyboard.press('Escape')
  assert.ok(await moreTools.evaluate((el) => el === document.activeElement))
  await click(a, '更多工具')
  await checkMenu(a.locator('.extra-tools'))
  await shot(a, 'canvas-menu-390')
  await a.keyboard.press('Escape')
  const camera = () => a.locator('.dom-layer').evaluate((el) => el.style.transform)
  const initialCamera = await camera()
  await click(a, '查看任务')
  await a.locator('.detail').waitFor()
  await a.goBack()
  await a.locator('.inspector').waitFor({ state: 'hidden' })
  await checkCanvasTools(a)
  assert.equal(await camera(), initialCamera)
  await click(a, '编辑文字')
  await a.setViewportSize({ width: 320, height: 400 })
  await a.waitForFunction(() => {
    const r = document.querySelector('.note-input')?.getBoundingClientRect()
    return (
      r &&
      r.width >= 200 &&
      r.top >= 48 &&
      r.bottom <= innerHeight &&
      r.left >= 0 &&
      r.right <= innerWidth
    )
  })
  await shot(a, 'canvas-keyboard')
  await a.keyboard.press('Escape')
  await a.locator('.note-input').waitFor({ state: 'detached' })
  assert.equal(await a.locator('.zoom button').nth(1).innerText(), priorZoom)
  await a.setViewportSize({ width: 1440, height: 900 })
  await a.emulateMedia({ colorScheme: 'light', reducedMotion: 'no-preference' })
  await click(a, '任务看板')
  await a.setViewportSize({ width: 1440, height: 540 })
  await select(a, '负责人筛选', '周舟 · @zhou_zhou')
  await click(a, '视图选项')
  await select(a, '任务排序', '截止日期')
  await a.keyboard.press('Escape')
  const column = a.locator('.lane.todo .cards')
  await column.evaluate((el) => {
    el.scrollTop = 160
  })
  const scrollTop = await column.evaluate((el) => el.scrollTop)
  assert.ok(scrollTop > 0)
  await openDocument(a)
  await a.locator('.cm-content').waitFor()
  await click(a, '任务看板')
  await a.waitForFunction((y) => document.querySelector('.lane.todo .cards')?.scrollTop === y, scrollTop)
  await a.locator('.applied').getByText('周舟').waitFor()
  await a.locator('.applied').getByText('截止日期').waitFor()
  await click(a, '清除筛选')
  await a.setViewportSize({ width: 1440, height: 900 })
  await select(a, '负责人筛选', '只看我的')
  const filter = a.getByRole('combobox', { name: '负责人筛选' })
  const filtered = await filter.innerText()
  await a.locator('.card').first().click()
  await a.locator('.detail').waitFor()
  await a.goBack()
  await a.locator('.inspector').waitFor({ state: 'hidden' })
  assert.equal(await filter.innerText(), filtered)
  await select(a, '负责人筛选', '全部成员')
  await click(a, '收起侧栏')
  await a.locator('.sidebar').waitFor({ state: 'detached' })
  await click(a, '展开侧栏')
  await a.locator('.sidebar').waitFor()
  await a.keyboard.press('Control+k')
  await a.locator('dialog').waitFor()
  await a.keyboard.press('Escape')
  await a.locator('dialog').waitFor({ state: 'detached' })
  await a.locator('.card').first().hover()
  await click(a, '账号菜单')
  await shot(a, 'menu')
  await a.keyboard.press('Escape')
  console.log('PASS 6 widths × light/dark, dense board, mobile dialogs, preview and canvas')
}
