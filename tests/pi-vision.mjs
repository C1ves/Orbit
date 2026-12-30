import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { click, button, projectFlow } from './pi-workspace.mjs'
import { drawSample } from './ink-sample.mjs'

const shots = 'test-results/vision/'
await mkdir(shots, { recursive: true })
const shot = async (page, name) => {
  await page.evaluate(() => document.fonts.ready)
  await page.screenshot({ path: shots + name + '.png', animations: 'disabled' })
  assert.ok(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    'No horizontal overflow',
  )
}
function png(messages) {
  const images = messages.flatMap((m) =>
    Array.isArray(m.content) ? m.content.filter((c) => c.type === 'image_url') : [],
  )
  assert.equal(images.length, 1)
  const src = images[0].image_url.url
  assert.match(src, /^data:image\/png;base64,iVBOR/)
  return src
}
await projectFlow(async ({ a, f, link, post, joinProject, send, upstream }) => {
  await f.db.query(`UPDATE ai_models SET capabilities=capabilities || '{"vision":true}'::jsonb`)
  await a.reload()
  const canvas = (await post('/resources', { kind: 'canvas', key: randomUUID(), name: '会议速记' })).id
  const path = link('canvas/' + canvas)
  await a.goto(path)
  await a.locator('.surface[data-ready=true]').waitFor()
  try {
    const select = await drawSample(a)
    const b = await joinProject()
    await b.goto(path)
    await b.locator('.surface[data-ready=true]').waitFor()
    await select()
    await a.getByText('已选 18 项', { exact: true }).waitFor()
    await shot(a, 'selection')
    await click(a, '识别笔迹')
    const thumb = a.locator('.ink-chip img')
    await thumb.waitFor()
    const preview = await thumb.getAttribute('src')
    await a.getByText('手写笔迹 · 18 笔', { exact: true }).waitFor()
    assert.equal(await a.getByLabel('资料范围', { exact: true }).innerText(), '仅消息与附件')
    await shot(a, 'attached')
    await click(a, '预览笔迹')
    await a.getByRole('dialog').getByAltText('白板笔迹').waitFor()
    await shot(a, 'preview')
    await click(a, '关闭窗口')
    let received
    upstream.respond(({ messages, tools }) => {
      received = { messages, tools }
      return { text: '明天 14:30' }
    })
    await click(a, '发送')
    await click(a, '确认并发送')
    await button(a, '放入白板').waitFor()
    assert.equal(png(received.messages), preview)
    assert.doesNotMatch(JSON.stringify(received.messages), /春季校园游园会|会议速记/)
    assert.ok(!received.tools.some((t) => t.function.name === 'read_canvas'))
    assert.equal(await thumb.count(), 0)
    await writeFile(shots + 'selected.png', Buffer.from(preview.split(',')[1], 'base64'))
    await click(a, '放入白板')
    await a.getByAltText('白板笔迹').waitFor()
    const text = a.getByLabel('转录文字')
    assert.equal(await text.inputValue(), '明天 14:30')
    await text.fill('明天 14:30 开会')
    await shot(a, 'review')
    await click(a, '添加文字')
    await button(a, '定位文字').waitFor()
    await a.getByText('已保存', { exact: true }).waitFor()
    await shot(a, 'placed')
    await click(a, '定位文字')
    await click(a, '编辑文字')
    assert.equal(await a.getByLabel('白板文字').inputValue(), '明天 14:30 开会')
    await a.keyboard.press('Control+Enter')
    await click(a, '撤销')
    await button(a, '放入白板').waitFor()
    await click(a, '重做')
    await button(a, '定位文字').waitFor()
    console.log('Selection, wire image, review, editable insertion, undo and redo passed')
    await click(a, '撤销')
    await a.getByText('已保存', { exact: true }).waitFor()
    await click(b, 'Pi 助手')
    await b.locator('.suggest').getByText('识别笔迹').waitFor()
    await b.locator('.suggest').getByText('识别笔迹').click()
    await b.getByText('手写笔迹 · 28 笔', { exact: true }).waitFor()
    const complete = await b.locator('.ink-chip img').getAttribute('src')
    assert.notEqual(preview, complete)
    await click(b, '移除笔迹')
    assert.equal(await b.getByLabel('发消息').inputValue(), '')
    let wire
    const answer = await send(b, '白板写了啥', ({ messages, results, call }) => {
      if (!results.length) return call('read_canvas')
      wire = messages
      return { text: '明天 14:30\n开会' }
    })
    assert.equal(png(wire), complete)
    assert.match(await answer.innerText(), /开会/)
    await writeFile(shots + 'all.png', Buffer.from(complete.split(',')[1], 'base64'))
    await shot(b, 'conversation')
    await click(b, '展开对话')
    await b.locator('.chat-heading').waitFor()
    for (const width of [390, 320]) {
      await b.setViewportSize({ width, height: 760 })
      await b.emulateMedia({ colorScheme: width === 320 ? 'dark' : 'light' })
      await click(b, '放入白板')
      await b.getByAltText('白板笔迹').waitFor()
      const dialog = b.getByRole('dialog')
      assert.ok(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
      await shot(b, 'review-' + width)
      if (width === 390) await click(b, '取消')
    }
    await click(b, '添加文字')
    await b.locator('.surface[data-ready=true]').waitFor()
    await click(b, '编辑文字')
    assert.equal(await b.getByLabel('白板文字').inputValue(), '明天 14:30\n开会')
    await b.keyboard.press('Control+Enter')
    await b.getByText('已保存', { exact: true }).waitFor()
    await shot(b, 'inserted-mobile')
    await click(a, '新对话')
    let latest
    await send(a, '只读便签和文本框，忽略手写内容', ({ messages, results, call }) => {
      if (!results.length) return call('read_canvas', { textOnly: true, statistics: true })
      latest = { messages, content: JSON.parse(results[0]) }
      return { text: '读取完毕' }
    })
    assert.equal(latest.content.items.length, 1)
    assert.equal(latest.content.items[0].text, '明天 14:30\n开会')
    assert.equal(latest.content.boards[0].graphics.pen, 28)
    assert.doesNotMatch(JSON.stringify(latest.messages), /image_url|iVBOR/)
    console.log(
      'Whole board, removal, tool-call image, mobile review, sync, original strokes and text-only reads passed',
    )
    await click(a, '新对话')
    await send(a, '把笔迹转录为文字放进白板', ({ results, call }) =>
      results.length ? call('prepare_canvas_text', { text: '明天 14:30\n开会' }) : call('read_canvas'),
    )
    await click(a, '放入白板')
    await a.getByAltText('白板笔迹').waitFor()
    await text.fill('明天 14:30 开会，带上物料清单')
    // Remove the top row from a different account while the preview is open.
    await b.setViewportSize({ width: 1280, height: 900 })
    await click(b, '适应画布')
    await click(b, '框选')
    const view = await b.locator('.surface').boundingBox()
    const cx = view.x + view.width / 2
    const cy = view.y + view.height / 2
    await b.mouse.move(cx - 200, cy - 190)
    await b.mouse.down()
    await b.mouse.move(cx + 200, cy - 46, { steps: 10 })
    await b.mouse.up()
    await b.getByText('已选 18 项', { exact: true }).waitFor()
    await click(b, '删除图形')
    await b.getByText('已保存', { exact: true }).waitFor()
    // The obsolete preview and submission action must disappear without a click.
    const modal = a.getByRole('dialog')
    await modal.getByRole('alert').filter({ hasText: '笔迹已变更' }).waitFor()
    assert.equal(await text.inputValue(), '明天 14:30 开会，带上物料清单')
    assert.equal(await modal.getByText('重新读取').count(), 0)
    assert.equal(await modal.getByText('添加文字').count(), 0)
    assert.equal(await modal.getByAltText('白板笔迹').count(), 0)
    await shot(a, 'stale')
    await modal.getByRole('button', { name: '关闭', exact: true }).click()
    await click(b, '撤销')
    await b.getByText('已保存', { exact: true }).waitFor()
    await click(a, '放入白板')
    await a.getByAltText('白板笔迹').waitFor()
    assert.equal(await text.inputValue(), '明天 14:30 开会，带上物料清单')
    await click(a, '取消')
    console.log('Concurrent stroke change blocked insertion and kept the corrected text through undo')
  } catch (e) {
    await shot(a, 'failure')
    throw e
  }
})
