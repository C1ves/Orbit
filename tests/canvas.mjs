import { openDocument } from './open-document.mjs'
import assert from 'node:assert/strict'
import { select } from './select.mjs'
import { checkCanvasTools } from './surfaces.mjs'

export async function canvasAttachments({ b, click, shot, stub, urls }) {
  // The box also contains a connector. Only the two labelled shapes are text attachments.
  await click(b, '适应画布')
  await click(b, '框选')
  const view = await b.locator('.surface').boundingBox()
  await b.mouse.move(view.x + 96, view.y + 36)
  await b.mouse.down()
  await b.mouse.move(view.x + view.width - 48, view.y + view.height - 96, { steps: 12 })
  await b.mouse.up()
  await b
    .locator('.context')
    .getByText(/已选 3 项/)
    .waitFor()
  await click(b, '整理选区')
  await b.locator('.composer .attachments button').nth(1).waitFor()
  // A stale ?source= from the earlier task jump must not re-select a single note on Pi open.
  await b
    .locator('.context')
    .getByText(/已选 3 项/)
    .waitFor()
  await checkCanvasTools(b)
  await shot(b, 'canvas-selection-pi')
  let upstream
  stub.respond(({ prompt }) => {
    upstream = prompt
    return { text: '我已收到两张便签。' }
  })
  const request = b.waitForRequest((r) => r.url().endsWith('/assistant/chat') && r.method() === 'POST')
  await b.getByLabel('发消息').fill('核对这两张便签的内容')
  await b.getByLabel('发消息').press('Enter')
  const payload = (await request).postDataJSON()
  assert.equal(payload.attachments.length, 2)
  assert.equal(new Set(payload.attachments.map((a) => a.source)).size, 2)
  const canvas = urls.path(b.url()).match(/^\/[1-9]\d*\/canvas\/([1-9]\d*)(?:\?|$)/)
  assert.ok(canvas)
  assert.ok(payload.attachments.every((a) => a.resource === Number(canvas[1])))
  await b.locator('.answer').getByText('我已收到两张便签。').waitFor()
  for (const title of ['完善校园地图入口', '发布开放日活动日程']) {
    assert.ok(payload.attachments.some((item) => item.text === title))
    assert.ok(upstream.includes(title))
  }
  await click(b, '关闭面板')
  await b.locator('.inspector').waitFor({ state: 'hidden' })
  await b
    .locator('.context')
    .getByText(/已选 3 项/)
    .waitFor()
  console.log('PASS whiteboard box selection sends both notes and distinct source IDs to Pi')
}
export async function canvas({ a, b, click, shot }) {
  for (const p of [a, b]) {
    await click(p, '在线白板')
    await p.locator('.surface[data-ready=true] canvas').waitFor()
  }
  const at = async (p, x, y) => {
    const r = await p.locator('.surface').boundingBox()
    return [r.x + x, r.y + y]
  }
  const tap = async (p, x, y) => p.mouse.click(...(await at(p, x, y)))
  const drag = async (p, x, y, x2, y2) => {
    await p.mouse.move(...(await at(p, x, y)))
    await p.mouse.down()
    await p.mouse.move(...(await at(p, x2, y2)), { steps: 8 })
    await p.mouse.up()
  }
  const note = async (p, x, y, text) => {
    await click(p, '便签')
    await tap(p, x, y)
    await p.getByLabel('白板文字').fill(text)
    await p.keyboard.press('Control+Enter')
  }
  await note(b, 170, 220, '完善校园地图入口')
  await a.locator('.hint').waitFor({ state: 'detached' })
  await note(a, 540, 220, '发布开放日活动日程')
  await click(a, '颜色 3')
  const corner = a.getByRole('button', { name: '调整右下角尺寸' })
  const initial = await corner.boundingBox()
  await drag(a, 746, 378, 770, 390)
  const resized = await corner.boundingBox()
  assert.equal(Math.round(resized.x - initial.x), 24)
  assert.equal(Math.round(resized.y - initial.y), 12)
  await click(a, '撤销')
  assert.deepEqual(await corner.boundingBox(), initial)
  await click(a, '连线')
  await drag(a, 390, 295, 515, 295)
  await tap(a, 243, 279)
  await checkCanvasTools(a)
  await click(a, '转为任务')
  assert.equal(await a.getByLabel('任务名称', { exact: true }).inputValue(), '完善校园地图入口')
  await select(a, '负责人', '周舟 · @zhou_zhou')
  await click(a, '创建任务')
  await b.locator('.note-link.todo').waitFor()
  await click(a, '关闭面板')
  await drag(b, 231, 280, 253, 325)
  await a.waitForFunction(() => parseInt(document.querySelector('.note-link').style.top) > 365)
  await b.getByText('已保存', { exact: true }).waitFor()
  await a.getByRole('button', { name: '橡皮擦', exact: true }).waitFor()
  await a.getByRole('button', { name: '插入图片', exact: true }).waitFor()
  assert.equal(await a.locator('.palette button svg').count(), 13)
  await shot(a, 'canvas')
  await openDocument(b)
  await b.locator('.cm-content').focus()
  await b.keyboard.press('Control+End')
  await click(b, '更多')
  await click(b, '引用任务')
  await b.locator('.pick-list button').filter({ hasText: '完善校园地图入口' }).click()
  await b.locator('article .reference.todo').click()
  await click(b, '开始任务')
  await click(b, '提交验收')
  await a.locator('.note-link.review').click()
  await click(a, '退回修改')
  await a.getByPlaceholder('退回原因').fill('补充位置')
  await click(a, '退回任务')
  await b.locator('article .reference.doing').waitFor()
  await click(b, '提交验收')
  await click(a, '验收通过')
  await a.locator('.note-link.done').waitFor()
  await b.locator('article .reference.done').nth(1).waitFor()
  await b.locator('.detail .text').filter({ hasText: '灵感白板' }).click()
  await b.locator('.note-link.done').waitFor()
  await b.locator('.context').getByText('查看任务').waitFor()
  await checkCanvasTools(b)
  await click(a, '关闭面板')
  await a.keyboard.press('Control+k')
  await a.locator('dialog input').fill('发布开放日')
  await a.locator('dialog [role=option]').filter({ hasText: '灵感白板' }).click()
  await a.locator('.context').getByText('转为任务').waitFor()
  await a.keyboard.press('Control+k')
  await a.locator('dialog input').fill('并发补充')
  await a.locator('dialog [role=option]').filter({ hasText: '项目说明' }).click()
  await a.waitForFunction(() => window.getSelection().toString().includes('并发补充'))
  await click(a, '任务看板')
  await click(a, '视图选项')
  await a.getByText('已完成 2 / 3').waitFor()
  await a.keyboard.press('Escape')
  await a.locator('.lane.done .card').filter({ hasText: '完善校园地图入口' }).waitFor()
  console.log(
    'PASS canvas notes, arrow, drag, task conversion, doc reference, shared review and source navigation',
  )
}
