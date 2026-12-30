import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { projectFlow, shot, button } from './pi-workspace.mjs'
import { checkMenu, checkCanvasTools } from './surfaces.mjs'
await projectFlow(async ({ link, account, post }) => {
  const title =
    '校园开放日接驳车和志愿服务组开放前准备要求及突发天气预案，确认来自东门的访客怎样在临时管制路段换乘，并协调讲解组与无障碍接送组的现场引导时间。'
  await post('/tasks', {
    title,
    description: '确认第一版路线图，今日下午 17:30 复核。',
    assignee: null,
    acceptance: '完成核对',
    due: '2026-12-25',
    key: randomUUID(),
  })
  for (let index = 0; index < 33; index++)
    await post('/tasks', {
      title: '校内停车路线调整 ' + index,
      description: '',
      acceptance: '',
      assignee: null,
      due: null,
      key: randomUUID(),
    })
  const docs = []
  for (let index = 1; index <= 9; index++)
    docs.push(
      await post('/resources', {
        kind: 'doc',
        name: '第 ' + index + ' 版分组安排及临时车辆调度计划、媒体采访行程表',
        content:
          '# 筹备方案 ' +
          index +
          '\n\n' +
          Array.from(
            { length: 80 },
            (_, k) => '第 ' + k + ' 组在南门集合，交接后发放所有工作牌，并清点资料。',
          ).join('\n\n'),
        key: randomUUID(),
      }),
    )
  const canvas = await post('/resources', {
    kind: 'canvas',
    name: '白板手机端操作窗口及菜单宽度验证',
    key: randomUUID(),
  })
  const m = await account(false, undefined, {
    isMobile: true,
    hasTouch: true,
    viewport: { width: 320, height: 742 },
  })
  const open = async (path) => {
    await m.goto(link(path))
  }
  const tap = async (name) => button(m, name).tap()
  try {
    await open('board')
    await m.locator('.lane.todo .card').first().waitFor()
    await tap('视图选项')
    await m.getByRole('combobox', { name: '任务排序' }).tap()
    await checkMenu(m.getByRole('listbox'))
    await shot(m, 'touch-sort')
    await m.getByRole('option', { name: '截止日期' }).tap()
    await tap('视图选项')
    const long = m.locator('.lane.todo .card').filter({ hasText: title.slice(0, 16) })
    assert.equal(await long.locator('strong').innerText(), title)
    await long.tap()
    await m.locator('.detail').waitFor()
    assert.equal(await m.locator('.task-title h2').innerText(), title)
    await shot(m, 'touch-long-title')
    await tap('编辑任务')
    const titleField = m.getByLabel('任务名称', { exact: true })
    assert.equal(await titleField.inputValue(), title)
    assert.equal(await m.getByLabel('验收标准', { exact: true }).inputValue(), '完成核对')
    assert.ok(
      await titleField.evaluate((el) => el.clientHeight > 96 && el.scrollWidth <= el.clientWidth),
    )
    await m.emulateMedia({ colorScheme: 'dark' })
    await shot(m, 'touch-edit-title')
    await tap('取消')
    await m.emulateMedia({ colorScheme: 'light' })
    await m.locator('dialog').waitFor({ state: 'detached' })
    await m.goBack()
    await m.locator('.inspector').waitFor({ state: 'hidden' })
    await m.waitForURL(link('board'))
    await m.getByRole('combobox', { name: '负责人筛选' }).tap()
    await checkMenu(m.getByRole('listbox'))
    await shot(m, 'touch-member')
    await m.getByRole('option', { name: '只看我的' }).tap()
    await m.locator('.lane.todo .empty-lane').waitFor()
    await shot(m, 'touch-empty')
    await tap('清除筛选')
    await open('doc/' + docs[0].id)
    await m.locator('.cm-content').waitFor()
    await m.getByRole('combobox', { name: '切换资源' }).tap()
    await checkMenu(m.locator('.choice-panel'))
    await shot(m, 'touch-pick-doc')
    await m.getByRole('combobox', { name: '搜索切换资源' }).fill('第 8')
    await m.getByRole('option').first().tap()
    await m.locator('.md-h1').filter({ hasText: '筹备方案 8' }).waitFor()
    await m.locator('.cm-content').focus()
    await m.keyboard.press('Control+a')
    await checkMenu(m.locator('.selection-menu'))
    await shot(m, 'touch-select-all')
    await m.keyboard.press('Control+End')
    await m.keyboard.press('Enter')
    await m.keyboard.type('/')
    await checkMenu(m.locator('.block-menu'))
    await shot(m, 'touch-slash')
    await m.keyboard.press('Escape')
    await m.getByText('已保存', { exact: true }).first().waitFor()
    await tap('更多')
    await checkMenu(m.locator('.document-menu'))
    await shot(m, 'touch-more')
    await m.keyboard.press('Escape')
    await open('canvas/' + canvas.id)
    await m.locator('.surface[data-ready=true]').waitFor()
    await tap('便签')
    await m.locator('.surface').tap({ position: { x: 86, y: 122 } })
    // A compatibility mouse event after touchend used to close this editor immediately.
    await m.getByLabel('白板文字').fill('交接时间 09:00')
    // Reproduce a keyboard overlay that shrinks only visualViewport. The layout
    // resize case is exercised separately in layout.mjs.
    await m.evaluate(() => {
      Object.defineProperty(visualViewport, 'height', { value: 368, configurable: true })
      visualViewport.dispatchEvent(new Event('resize'))
    })
    await m.waitForFunction(() => {
      const box = document.querySelector('.note-input').getBoundingClientRect()
      return box.top >= 56 && box.bottom <= visualViewport.height
    })
    await m.evaluate(() => {
      delete visualViewport.height
      visualViewport.dispatchEvent(new Event('resize'))
    })
    await m.keyboard.press('Control+Enter')
    await checkCanvasTools(m)
    await shot(m, 'touch-note')
    await tap('更多工具')
    await checkMenu(m.locator('.extra-tools'))
    await shot(m, 'touch-tools')
    await tap('矩形')
    await m.locator('.surface').tap({ position: { x: 136, y: 432 } })
    await checkCanvasTools(m)
    await tap('填充颜色')
    await checkMenu(m.locator('.color-options'))
    await shot(m, 'touch-color')
    await tap('颜色 3')
    await m.getByText('已保存', { exact: true }).first().waitFor()
    await shot(m, 'touch-rect')
    for (const handle of await m.locator('.resize-handle').all()) {
      const box = await handle.boundingBox()
      assert.ok(box.x >= 0 && box.x + box.width <= m.viewportSize().width)
    }
    console.log(
      'PASS touch long tasks, toggles, searchable resources, all-selection and slash command, canvas palette',
    )
  } catch (e) {
    await shot(m, 'touch-failure')
    throw e
  }
})
