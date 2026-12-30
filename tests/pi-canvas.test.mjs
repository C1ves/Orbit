import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import * as Y from 'yjs'
import { fixture } from './fixture.mjs'
import { configure, intercept, messagesWire } from './upstream.mjs'
import { login, pendingEdit, room } from './pi-session.mjs'

function put(doc, kind, text, x = 80) {
  const id = randomUUID()
  const shape = new Y.Map()
  const fields = { kind, at: { x, y: 180 }, w: 180, h: 150, points: [], fill: '#ffec9e' }
  for (const [key, value] of Object.entries(fields)) shape.set(key, value)
  shape.set('text', new Y.Text(text))
  doc.getMap('shapes').set(id, shape)
  return id
}

test('Pi reads real Yjs whiteboards and limits disclosure to the authorized scope', async (t) => {
  const stub = intercept()
  t.after(stub.reset)
  const f = await fixture()
  let live
  t.after(async () => {
    await live?.close()
    return f.cleanup()
  })
  const a = await login(f, { name: 'asker', password: randomUUID() }, 'register')
  const b = await login(f, { name: 'designer', password: randomUUID() }, 'register')
  const { id } = await a('/projects', { name: '展台准备' })
  const model = await configure(f.db, id)
  const project = '/projects/' + id
  await b('/projects/join', await a(project + '/invites', {}))
  const { resources } = await a(project + '/board')
  const primary = resources.find((r) => r.kind === 'canvas').id
  const doc = resources.find((r) => r.kind === 'doc').id
  const other = (await b('/projects', { name: '不共享' })).id
  const foreign = (await b('/projects/' + other + '/board')).resources.find(
    (r) => r.kind === 'canvas',
  ).id
  const second = (
    await a(project + '/resources', { key: randomUUID(), name: '设备清单', kind: 'canvas' })
  ).id
  const saved = new Y.Doc()
  put(saved, 'note', '带上胶带和投影仪')
  await f.db.query('UPDATE resources SET snapshot=$1 WHERE id=$2', [
    Buffer.from(Y.encodeStateAsUpdate(saved)),
    second,
  ])
  saved.destroy()
  // A normal 32-card board used to fill the discovery page before any resources.
  await f.db.query(
    "INSERT INTO tasks(project,num,title) SELECT $1,n,'任务'||n FROM generate_series(1,32) n",
    [id],
  )
  const path = project + '/assistant/chat'
  const query = {
    model,
    receiver: model + ':1',
    acceptedReceiver: model + ':1',
    text: '白板上写了什么？',
    scope: 'project',
  }
  const send = async (extra, respond) => {
    const calls = []
    stub.respond((args) => {
      calls.push(args)
      return respond?.(args) ?? { text: '核对完毕' }
    })
    const events = await a(path, { ...query, ...extra })
    const answer = events.at(-1).done
    assert.ok(answer && !answer.data.error, JSON.stringify(events.at(-1)).slice(0, 200))
    return { calls, answer, user: events[0].user }
  }
  const read =
    (args = {}) =>
    ({ call, results }) => {
      if (!results.length) return call('read_canvas', args)
      const last = JSON.parse(results.at(-1))
      if (last.next != null) return call('read_canvas', { ...args, offset: last.next })
      return { text: '核对完毕' }
    }
  live = await room(f, b, id, primary)
  const note = put(live.doc, 'note', '西门集合')
  const text = put(live.doc, 'text', '摄影签到处', 330)
  const deleted = put(live.doc, 'note', '移除内容')
  live.doc.getMap('shapes').delete(deleted)
  await live.saved()

  await t.test('first turn can discover a whiteboard without first locating a numeric ID', async () => {
    const { calls } = await send({})
    const names = calls[0].tools.map((tool) => tool.function.name)
    assert.ok(names.includes('read_canvas'))
    assert.match(calls[0].messages[0].content, /read_canvas/)
    const byName = await send({}, read({ name: '设备清单' }))
    const wire = byName.calls.at(-1).results.join('')
    assert.match(wire, /带上胶带和投影仪/)
    assert.doesNotMatch(wire, /摄影签到处/)
  })

  await t.test(
    'current board reads a teammate’s live changes before the snapshot can commit',
    async () => {
      await pendingEdit(f, primary, async () => {
        const shape = live.doc.getMap('shapes').get(note).get('text')
        shape.delete(0, shape.length)
        shape.insert(0, '东门集合，07:50 截止')
        await live.sync()
        const { calls, user, answer } = await send({ currentCanvas: primary }, read())
        assert.equal(user.data.currentCanvas, primary)
        assert.match(calls[0].prompt, /当前白板.*\n.*灵感白板/)
        const wire = calls.at(-1).results.join('')
        assert.match(wire, /东门集合，07:50 截止/)
        assert.match(wire, /摄影签到处/)
        assert.doesNotMatch(wire, /西门集合|移除内容|带上胶带和投影仪/)
        const items = JSON.parse(calls.at(-1).results[0]).items
        assert.equal(items.find((item) => item.source === note).kind, 'note')
        assert.equal(items.find((item) => item.source === text).kind, 'text')
        assert.deepEqual(new Set(answer.data.sources.map((s) => s.source)), new Set([note, text]))
        assert.ok(answer.data.sources.every((s) => s.id === primary && s.kind === 'canvas'))
        assert.equal(answer.data.sources.find((s) => s.source === text).snippet, '摄影签到处')
        const legacy = await send({}, ({ call, results }) =>
          results.length
            ? { text: '已阅读' }
            : call('read_resource', { resource: primary, source: note }),
        )
        assert.match(legacy.calls.at(-1).results[0], /东门集合，07:50 截止/)
        assert.doesNotMatch(legacy.calls.at(-1).results[0], /摄影签到处/)
        assert.match(legacy.answer.data.sources[0].snippet, /东门集合/)
      })
    },
  )

  await t.test('Messages returns the live whiteboard under its own tool call ID', async (sub) => {
    await f.db.query('UPDATE ai_connections SET messages=chat')
    await f.db.query("UPDATE ai_models SET protocol='anthropic-messages' WHERE id=$1", [model])
    try {
      const wire = messagesWire(sub, 'read_canvas', {}, '核对完毕')
      const events = await a(path, { ...query, currentCanvas: primary })
      const done = events.at(-1).done
      assert.ok(done && !done.data.error)
      assert.equal(wire.length, 2)
      assert.ok(wire[0].tools.some((tool) => tool.name === 'read_canvas'))
      assert.doesNotMatch(JSON.stringify(wire[0].messages), /摄影签到处|东门集合/)
      const result = wire[1].messages.at(-1).content[0]
      assert.equal(result.type, 'tool_result')
      assert.equal(result.tool_use_id, 'call_lookup')
      const page = JSON.parse(
        typeof result.content === 'string' ? result.content : result.content[0].text,
      )
      assert.deepEqual(
        page.items.map((item) => item.text),
        ['东门集合，07:50 截止', '摄影签到处'],
      )
      assert.deepEqual(
        done.data.sources.map((source) => source.source),
        [note, text],
      )
    } finally {
      await f.db.query("UPDATE ai_models SET protocol='openai-completions' WHERE id=$1", [model])
    }
  })

  await t.test('all boards, long items and page boundaries are readable', async () => {
    for (let i = 0; i < 16; i++) put(live.doc, 'note', '材料编号-' + i + '-结束', 70 * i)
    put(live.doc, 'text', '很长'.repeat(1150) + '补充材料在尾部')
    await live.sync()
    const { calls } = await send({ currentCanvas: primary }, read({ all: true }))
    const { results } = calls.at(-1)
    assert.ok(results.length >= 3)
    const wire = results.join('')
    assert.match(wire, /带上胶带和投影仪/)
    assert.match(wire, /补充材料在尾部/)
    for (let i = 0; i < 16; i++) assert.equal(wire.split('材料编号-' + i + '-结束').length, 2)
  })

  await t.test('message-only and tool-free models receive the selected text only', async () => {
    const source = { resource: primary, source: text, text: '摄影签到处' }
    const extra = { scope: 'message', attachments: [source] }
    for (const tools of [true, false]) {
      await f.db.query(
        "UPDATE ai_models SET capabilities=jsonb_set(capabilities,'{tools}',$1) WHERE id=$2",
        [JSON.stringify(tools), model],
      )
      const { calls } = await send(extra)
      assert.ok(!calls[0].tools?.some((t) => ['read_canvas', 'read_resource'].includes(t.function.name)))
      assert.match(calls[0].prompt, /摄影签到处/)
      assert.doesNotMatch(calls[0].prompt, /集合|投影仪|材料编号/)
    }
    await f.db.query(
      "UPDATE ai_models SET capabilities=jsonb_set(capabilities,'{tools}','true') WHERE id=$1",
      [model],
    )
    await a(path, { ...query, ...extra, attachments: [{ ...source, text: '已经不存在的文字' }] }, 409)
    await a(path, { ...query, ...extra, currentCanvas: primary }, 403)
    await a(path, { ...query, currentCanvas: foreign }, 404)
    await a(path, { ...query, currentCanvas: doc }, 404)
    const restricted = await send({}, ({ call, results }) =>
      results.length ? { text: '已核对权限' } : call('read_canvas', { resource: foreign }),
    )
    assert.match(restricted.calls.at(-1).results[0], /不可访问|不存在/)
    assert.deepEqual(restricted.answer.data.sources, [])
  })

  await t.test('empty, drawing-only and identically named boards remain distinguishable', async () => {
    const add = async (name) =>
      (await a(project + '/resources', { key: randomUUID(), kind: 'canvas', name })).id
    const empty = await add('空白')
    const blank = await send({ currentCanvas: empty }, read())
    const result = JSON.parse(blank.calls.at(-1).results[0])
    assert.equal(result.boards[0].objects, 0)
    assert.equal(result.items.length, 0)
    const graphics = new Y.Doc()
    put(graphics, 'rect', '')
    put(graphics, 'ellipse', '')
    for (const type of ['pen', 'arrow']) put(graphics, type, '图形的隐藏属性')
    await f.db.query('UPDATE resources SET snapshot=$1 WHERE id=$2', [
      Buffer.from(Y.encodeStateAsUpdate(graphics)),
      empty,
    ])
    graphics.destroy()
    const drawing = await send({ currentCanvas: empty }, read())
    const info = JSON.parse(drawing.calls.at(-1).results[0])
    assert.equal(info.boards[0].objects, 4)
    assert.equal(info.boards[0].withText, 0)
    assert.deepEqual(info.boards[0].graphics, { rect: 1, pen: 1, ellipse: 1, arrow: 1 })
    assert.match(info.limits, /手绘.*不能识别/)
    assert.doesNotMatch(drawing.calls.at(-1).results[0], /图形的隐藏属性/)
    // Both shapes expose “编辑文字” in the canvas toolbar. Their labels are
    // visible, while a pen/arrow has no text editor or visible label.
    const labelled = new Y.Doc()
    const rect = put(labelled, 'rect', '接待处', 300)
    const oval = put(labelled, 'ellipse', '一楼出口', 60)
    put(labelled, 'pen', '不显示的笔迹属性')
    await f.db.query('UPDATE resources SET snapshot=$1 WHERE id=$2', [
      Buffer.from(Y.encodeStateAsUpdate(labelled)),
      empty,
    ])
    labelled.destroy()
    const response = await send({ currentCanvas: empty }, read())
    const labels = JSON.parse(response.calls.at(-1).results[0])
    assert.equal(labels.boards[0].withText, 2)
    assert.deepEqual(
      labels.items.map((i) => [i.source, i.kind, i.text]),
      [
        [oval, 'ellipse', '一楼出口'],
        [rect, 'rect', '接待处'],
      ],
    )
    assert.doesNotMatch(response.calls.at(-1).results[0], /笔迹属性/)
    const sameName = await add('设备清单')
    const checklist = new Y.Doc()
    for (let i = 0; i < 17; i++) put(checklist, 'note', '设备编号-' + i)
    await f.db.query('UPDATE resources SET snapshot=$1 WHERE id=$2', [
      Buffer.from(Y.encodeStateAsUpdate(checklist)),
      sameName,
    ])
    checklist.destroy()
    const multiple = await send({ currentCanvas: primary }, read({ name: '设备清单' }))
    const pages = multiple.calls.at(-1).results.map((r) => JSON.parse(r))
    assert.equal(pages.length, 3)
    assert.deepEqual(
      pages[0].boards.map((board) => board.resource),
      [second, sameName],
    )
    const items = pages.flatMap((p) => p.items)
    assert.equal(new Set(items.map((item) => item.source)).size, 18)
    assert.equal(items.filter((item) => item.resource === sameName).length, 17)
  })

  await t.test(
    'disabled assistant, disabled model and unlisted model do not send anything',
    async () => {
      let calls = 0
      stub.respond(() => {
        calls++
        return { text: '不得请求' }
      })
      const payload = { ...query, currentCanvas: primary }
      await f.db.query("UPDATE ai_settings SET mode='off'")
      await a(path, payload, 503)
      await f.db.query("UPDATE ai_settings SET mode='live'")
      await f.db.query('UPDATE ai_models SET enabled=false WHERE id=$1', [model])
      await a(path, payload, 403)
      await f.db.query('UPDATE ai_models SET enabled=true WHERE id=$1', [model])
      await f.db.query('UPDATE project_pi SET selectable=false,"defaultModel"=NULL')
      await a(path, payload, 403)
      assert.equal(calls, 0)
    },
  )
})
