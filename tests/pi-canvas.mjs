import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { click, projectFlow, shot } from './pi-workspace.mjs'

await projectFlow(async ({ a, link, account, post, send }) => {
  for (let i = 1; i <= 32; i++) {
    await post('/tasks', {
      title: '测试清单 ' + i,
      description: '',
      acceptance: '',
      assignee: null,
      due: null,
      key: randomUUID(),
    })
  }
  const canvas = (await post('/resources', { name: '集合点分布图', kind: 'canvas', key: randomUUID() }))
    .id
  const path = link('canvas/' + canvas)
  await a.goto(path)
  await a.locator('.surface[data-ready=true]').waitFor()
  const site = '蓝花楹剧场西门'
  const code = '三号核对点 · 交接号 6E-218'
  const newer = '变更为红枫厅南门'
  async function write(page, tool, x, y, text) {
    await click(page, tool)
    const r = await page.locator('.surface').boundingBox()
    await page.mouse.click(r.x + x, r.y + y)
    if (tool === '矩形' || tool === '椭圆') await click(page, '编辑文字')
    await page.getByLabel('白板文字').fill(text)
    if (tool === '文字') {
      const field = page.getByLabel('白板文字')
      assert.ok(await field.evaluate((el) => el.clientHeight >= el.scrollHeight))
      await field.fill(text + '\n随访登记处\n补充材料放在门口')
      await page.waitForFunction(() => document.querySelector('.note-input').clientHeight >= 138)
      await field.fill(text)
    }
    await page.keyboard.press('Control+Enter')
  }
  await write(a, '便签', 272, 210, site)
  await write(a, '文字', 552, 230, code)
  await write(a, '矩形', 272, 432, '接待处')
  await write(a, '椭圆', 552, 432, '一楼出口')
  await a.getByText('已保存', { exact: true }).waitFor()
  await a.keyboard.press('Escape')
  await click(a, 'Pi 助手')
  await a.getByLabel('发消息').waitFor()
  let record
  function read({ tools, results, call, messages }) {
    const direct = tools.some((t) => t.function.name === 'read_canvas')
    if (!results.length) return direct ? call('read_canvas') : call('search_project', { query: '' })
    record = { direct, result: results.at(-1), messages: JSON.stringify(messages) }
    const raw = results.at(-1)
    return {
      text: raw.includes(code)
        ? (raw.includes(newer) ? newer : site) + '，' + code
        : '未在工具返回中找到白板内容',
    }
  }
  const first = await send(a, '我现在打开的白板上写了什么？', read)
  console.log(
    'canvas tool',
    record.direct,
    'note',
    record.result.includes(site),
    'text',
    record.result.includes(code),
  )
  await shot(a, 'canvas-side')
  assert.ok(
    record.result.includes(site) && record.result.includes(code),
    'The first tool result must include actual note and text',
  )
  assert.ok(
    record.result.includes('接待处') && record.result.includes('一楼出口'),
    'Visible shape labels must be readable',
  )
  assert.match(await first.innerText(), /蓝花楹剧场西门/)
  await first.locator('summary').click()
  await first.locator('.cite').filter({ hasText: '集合点分布图' }).first().waitFor()
  await shot(a, 'canvas-sources')
  await click(a, '展开对话')
  const b = await account()
  await b.goto(path)
  await b.locator('.surface[data-ready=true]').waitFor()
  const r = await b.locator('.surface').boundingBox()
  await b.getByText('已保存', { exact: true }).waitFor()
  const center = await b.locator('.dom-layer').evaluate((e) => {
    const m = new DOMMatrix(getComputedStyle(e).transform)
    return { x: m.e + 320 * m.a, y: m.f + 252 * m.d }
  })
  await b.mouse.click(r.x + center.x, r.y + center.y)
  await click(b, '编辑文字')
  await b.getByLabel('白板文字').fill(newer)
  await b.keyboard.press('Control+Enter')
  await send(a, '重新读白板，现在的集合点在哪里？', read)
  assert.ok(
    record.result.includes(newer) && !record.result.includes(site),
    'live edit must supersede the old note',
  )
  await shot(a, 'canvas-full')
  await click(b, '整理选区')
  await b.locator('.composer .attachments button').first().waitFor()
  let attached
  await send(b, '只看我选中的便签', ({ messages, tools }) => {
    attached = JSON.stringify(messages)
    assert.ok(!tools.some((t) => t.function.name === 'read_canvas'))
    return { text: '已收到选区' }
  })
  assert.ok(
    attached.includes(newer) && !attached.includes(code),
    'a selection cannot send neighbouring content',
  )
  await shot(b, 'canvas-selection')
  await click(b, '新对话')
  await b.getByLabel('移除当前白板').waitFor()
  assert.equal(await b.getByLabel('资料范围', { exact: true }).innerText(), '任务、文档与白板')
  await send(b, '再看一遍当前白板', read)
  assert.ok(
    record.direct && record.result.includes(code),
    'one selection must not limit later conversations',
  )
  await click(a, '新对话')
  await send(a, '读出集合点分布图上的文字。', ({ results, call, ...ctx }) =>
    results.length ? read({ ...ctx, results, call }) : call('read_canvas', { name: '集合点分布图' }),
  )
  assert.ok(record.result.includes(newer) && record.result.includes(code))
  console.log(
    'PASS live whiteboard note, plain text, current canvas, named canvas, edit on device B, selection-only visibility',
  )
})
