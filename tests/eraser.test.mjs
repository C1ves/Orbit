import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import * as Y from 'yjs'
import { createCanvas, loadImage } from '@napi-rs/canvas'
import { penRuns, strokeData } from '@orbit/contracts'
import { eraseRuns, eraseSweep, penCurve } from '../apps/web/src/canvas/eraser.ts'
import { applyErasures, readShape } from '../apps/web/src/canvas/model.ts'
import { readInk, renderInk } from '../apps/api/src/pi/ink.ts'
import { fixture } from './fixture.mjs'
import { configure, intercept } from './upstream.mjs'
import { login, room, pendingEdit } from './pi-session.mjs'

const p = (x, y = 0) => ({ x, y })
const horizontal = [0, 0, 100, 0]
function put(doc, kind = 'pen', points = horizontal, at = p(0), text = '') {
  const id = randomUUID()
  const value = new Y.Map()
  for (const [k, v] of Object.entries({ kind, points, at, w: 100, h: 1, fill: '#fafafa' }))
    value.set(k, v)
  value.set('text', new Y.Text(text))
  doc.getMap('shapes').set(id, value)
  return id
}
const shapes = (doc) =>
  Array.from(doc.getMap('shapes'), ([id, v]) => readShape(v, id)).filter((s) => s.w > 0)
function erase(doc, x, to = p(x, 20), radius = 10) {
  const changes = new Map()
  eraseSweep(shapes(doc), changes, p(x, -20), to, radius)
  applyErasures(doc, changes)
}
const reload = (doc) => {
  const copy = new Y.Doc()
  Y.applyUpdate(copy, Y.encodeStateAsUpdate(doc))
  return copy
}
async function bitmap(data) {
  const image = await loadImage(Buffer.from(data, 'base64'))
  const context = createCanvas(image.width, image.height).getContext('2d')
  context.drawImage(image, 0, 0)
  return (x, y = 32) => context.getImageData(x, y, 1, 1).data[0]
}

test('circle tap, swept drag, curve, dot, negative coordinates and repeated erasures', () => {
  const line = penCurve(horizontal)
  const tap = eraseRuns(line, p(50), p(50), 10)
  assert.deepEqual(tap, [
    { start: 0, points: [0, 0, 40, 0] },
    { start: 60, points: [60, 0, 100, 0] },
  ])
  assert.deepEqual(eraseRuns(line, p(50, -1000), p(50, 1000), 10), tap)
  assert.deepEqual(eraseRuns(line, p(50, 1000), p(50, -1000), 10), tap)
  assert.deepEqual(eraseRuns(line, p(0, 2), p(100, 2), 10), [])
  assert.equal(eraseRuns(line, p(70, 11), p(30, 11), 10), line)
  assert.deepEqual(
    eraseRuns(tap, p(20, -50), p(20, 50), 5).map((v) => v.points),
    [
      [0, 0, 15, 0],
      [25, 0, 40, 0],
      [60, 0, 100, 0],
    ],
  )
  for (const dot of [
    [0, 0],
    [0, 0, 0, 0],
    [3, -2, 3, -2, 3, -2],
    [0, 0, 0.1, 0.1],
  ])
    assert.deepEqual(eraseRuns(penCurve(dot), p(-80), p(80), 8), [])
  const curved = penCurve([-32, 12, 0, 18, 28, 12, 58, 36])
  assert.deepEqual(penCurve([]), [])
  assert.deepEqual(penCurve([2, 1, 5]), [])
  assert.equal(eraseRuns(curved, p(0, -50), p(0, 90), 10).length, 2)
  const diagonal = eraseRuns(line, p(-20, -70), p(120, 70), 10)
  assert.ok(Math.abs(diagonal[0].points.at(-2) - (50 - 10 * Math.SQRT2)) < 1e-7)
})

test('one Yjs erasure clips the actual geometry, keeps non-ink and invalidates the Pi preview', async () => {
  const doc = new Y.Doc()
  const id = put(doc)
  const dot = put(doc, 'pen', [0, 0, 0.1, 0.1], p(50))
  for (const kind of ['note', 'arrow', 'text', 'rect', 'ellipse']) put(doc, kind, [], p(0), '保留')
  const old = readInk(doc, 1)
  const map = doc.getMap('shapes')
  const manager = new Y.UndoManager(map)
  erase(doc, 50)
  assert.deepEqual(penRuns(map.get(dot)), [])
  for (const key of ['points', 'at', 'w', 'h', 'text', 'fill'])
    assert.equal(map.get(dot).has(key), false)
  assert.ok(!map.get(id).has('points'))
  assert.equal(shapes(doc).filter((s) => s.kind !== 'pen' && s.text === '保留').length, 5)
  const clipped = readInk(doc, 1)
  assert.equal(clipped.ref.strokes.length, 1)
  assert.notEqual(clipped.ref.fingerprint, old.ref.fingerprint)
  assert.throws(() => readInk(doc, 1, old.ref.strokes), /变更/)
  const s = shapes(doc).find((s) => s.id === id)
  assert.deepEqual(strokeData(s.id, s.at, s.points, s.paths), clipped.strokes[0])
  assert.deepEqual(clipped.strokes[0].rest, [[60, 0, 100, 0]])
  const pixel = await bitmap((await renderInk(clipped)).data)
  assert.ok(pixel(112) < 50 && pixel(352) < 50)
  for (let i = 200; i < 264; i++)
    assert.equal(pixel(i), 255, 'gap in the actual provider image must remain white')
  assert.deepEqual(readInk(reload(doc), 1), clipped)
  manager.undo()
  assert.deepEqual(readInk(doc, 1), old)
  manager.redo()
  assert.deepEqual(readInk(doc, 1), clipped)
  manager.destroy()
  doc.destroy()
})

test('simultaneous cuts on one pen merge without restoring a peer’s erased area', () => {
  const a = new Y.Doc()
  put(a)
  const b = reload(a)
  const history = new Y.UndoManager(a.getMap('shapes'))
  erase(a, 25)
  erase(b, 75)
  const merge = () => {
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a), 'remote')
    Y.applyUpdate(a, Y.encodeStateAsUpdate(b), 'remote')
    assert.deepEqual(shapes(a), shapes(b))
  }
  merge()
  assert.deepEqual(shapes(a)[0].paths, [
    [0, 0, 15, 0],
    [35, 0, 65, 0],
    [85, 0, 100, 0],
  ])
  history.undo()
  merge()
  assert.deepEqual(shapes(b)[0].paths, [
    [0, 0, 65, 0],
    [85, 0, 100, 0],
  ])
  history.redo()
  merge()
  erase(b, 50)
  merge()
  assert.deepEqual(shapes(a)[0].paths, [
    [0, 0, 15, 0],
    [35, 0, 40, 0],
    [60, 0, 65, 0],
    [85, 0, 100, 0],
  ])
  assert.deepEqual(readInk(reload(a), 1), readInk(b, 1))
  history.destroy()
  a.destroy()
  b.destroy()
})

test('undoing a full erasure keeps the gap made concurrently by another person', async () => {
  const a = new Y.Doc()
  const id = put(a)
  const b = reload(a)
  const history = new Y.UndoManager(a.getMap('shapes'))
  const other = new Y.UndoManager(b.getMap('shapes'))
  const sync = () => {
    Y.applyUpdate(b, Y.encodeStateAsUpdate(a), 'remote')
    Y.applyUpdate(a, Y.encodeStateAsUpdate(b), 'remote')
    assert.deepEqual(shapes(a), shapes(b))
  }
  erase(a, 50, p(50, 20), 60)
  erase(b, 50)
  sync()
  assert.deepEqual(shapes(a), [])
  assert.throws(() => readInk(b, 1, [id]), /变更/)
  history.undo()
  sync()
  assert.deepEqual(shapes(a)[0].paths, [
    [0, 0, 40, 0],
    [60, 0, 100, 0],
  ])
  const pixel = await bitmap((await renderInk(readInk(reload(b), 1))).data)
  assert.equal(pixel(232), 255)
  assert.ok(pixel(108) < 50 && pixel(358) < 50)
  history.redo()
  sync()
  assert.throws(() => readInk(b, 1), /没有手写笔迹/)
  other.undo()
  sync()
  assert.deepEqual(shapes(a), [])
  history.undo()
  sync()
  assert.deepEqual(shapes(a)[0].points, horizontal)
  history.destroy()
  other.destroy()
  a.destroy()
  b.destroy()
})

test('complementary cuts whose union covers a whole pen leave nothing visible or readable', () => {
  const a = new Y.Doc()
  put(a)
  const b = reload(a)
  erase(a, 25, p(25, 20), 28)
  erase(b, 75, p(75, 20), 28)
  Y.applyUpdate(a, Y.encodeStateAsUpdate(b))
  assert.deepEqual(shapes(a), [])
  assert.throws(() => readInk(a, 1), /没有手写笔迹/)
  a.destroy()
  b.destroy()
})

test('after erasing, Pi cannot restore old ink through history, a summary, a stale attachment or a private quote', async (t) => {
  const stub = intercept()
  t.after(stub.reset)
  const f = await fixture()
  let live
  t.after(async () => {
    await live?.close()
    await f.cleanup()
  })
  const a = await login(f, { name: 'reader', password: randomUUID() }, 'register')
  const b = await login(f, { name: 'eraser', password: randomUUID() }, 'register')
  const { id: project } = await a('/projects', { name: '同步检查' })
  const model = await configure(f.db, project)
  await f.db.query(`UPDATE ai_models SET capabilities=capabilities || '{"vision":true}'::jsonb`)
  const path = '/projects/' + project
  await b('/projects/join', await a(path + '/invites', {}))
  const resource = (await a(path + '/board')).resources.find((r) => r.kind === 'canvas').id
  live = await room(f, b, project, resource)
  const id = put(live.doc)
  await live.saved()
  const base = path + '/assistant',
    chat = base + '/chat',
    preview = base + '/ink'
  const query = {
    model,
    receiver: model + ':1',
    acceptedReceiver: model + ':1',
    text: '白板写了啥',
    scope: 'project',
    currentCanvas: resource,
  }
  const { image, ...ink } = await a(preview, { resource, strokes: [id] })
  const trace = []
  function respond(fn) {
    stub.respond((ctx) => {
      trace.push(ctx)
      return fn(ctx)
    })
  }
  respond(({ results, call }) => (results.length ? { text: '旧字样-南门408' } : call('read_canvas')))
  const first = await a(chat, query)
  const thread = first[0].thread,
    answer = first.at(-1).done
  assert.equal(answer.data.error, undefined)
  assert.equal(answer.body, '旧字样-南门408')
  assert.ok(JSON.stringify(trace.at(-1).messages).includes(image))
  respond(() => ({ text: '归纳旧稿-408' }))
  const indirect = (await a(chat, { ...query, thread, text: '把刚才的结果归纳一下' })).at(-1).done
  assert.match(JSON.stringify(trace.at(-1).messages), /旧字样-南门408/)
  assert.equal(indirect.data.ink, undefined)
  assert.equal(indirect.data.inkSources[0].fingerprint, ink.fingerprint)
  trace.length = 0
  respond(({ results, call }) => {
    if (!results.length) return call('read_history')
    if (results.length === 1) return call('read_canvas')
    return { text: JSON.parse(results.at(-1)).boards[0].empty ? '白板是空的' : '更新后的内容' }
  })
  const inspect = async () => {
    const before = trace.length
    const result = (await a(chat, { ...query, thread, history: [answer.id, indirect.id] })).at(-1).done
    assert.equal(result.data.error, undefined)
    assert.equal(trace.length, before + 3)
    const last = trace.at(-1)
    assert.doesNotMatch(JSON.stringify(last.messages), /旧字样|归纳旧稿|南门408/)
    assert.doesNotMatch(JSON.stringify(last.results), /旧字样|归纳旧稿|南门408/)
    assert.ok(!JSON.stringify(last.messages).includes(image))
    return last
  }
  let trimmed
  await pendingEdit(f, resource, async () => {
    erase(live.doc, 50)
    await live.sync()
    await a(preview, ink, 409)
    await a(chat, { model, scope: 'message', receiver: query.receiver, text: '读一下', ink }, 409)
    await a(
      chat,
      { ...query, thread, reference: { message: answer.id, key: 'document', content: answer.body } },
      409,
    )
    assert.equal(trace.length, 0)
    const last = await inspect()
    trimmed = await a(preview, { resource, strokes: [id] })
    assert.ok(JSON.stringify(last.messages).includes(trimmed.image))
    const pixel = await bitmap(trimmed.image)
    assert.equal(pixel(232), 255)
    assert.ok(pixel(108) < 50)
  })
  const history = await a(base + '/threads/' + thread)
  assert.ok(
    history.items.some((row) => row.body === answer.body),
    'UI history remains intact',
  )
  // Delete the two remaining ends, then verify live and persisted state.
  erase(live.doc, 50, p(50, 20), 60)
  await live.sync()
  await a(preview, { resource, strokes: [id] }, 409)
  const blank = async () => {
    const last = await inspect()
    assert.doesNotMatch(JSON.stringify(last.messages), /image_url|iVBORw0|更新后的内容/)
    assert.deepEqual(JSON.parse(last.results.at(-1)).boards[0].empty, true)
  }
  await blank()
  for (let i = 0; i < 100; i++) {
    const { rows } = await f.db.query('SELECT snapshot FROM resources WHERE id=$1', [resource])
    const copy = new Y.Doc()
    if (rows[0].snapshot) Y.applyUpdate(copy, rows[0].snapshot)
    const pen = copy.getMap('shapes').get(id)
    const empty = pen && penRuns(pen)?.length === 0 && !pen.has('points') && !pen.has('at')
    copy.destroy()
    if (empty) break
    if (i === 99) assert.fail('erasure was never saved')
    await delay(50)
  }
  await live.close()
  live = undefined
  await f.restart()
  await a(preview, ink, 409)
  await blank()

  await t.test(
    'erasing during recognition aborts only affected requests and discards late text',
    async () => {
      live = await room(f, b, project, resource)
      const next = put(live.doc)
      await live.sync()
      const states = []
      respond(async ({ results, call, signal }) => {
        if (!results.length) return call('read_canvas')
        const note = put(live.doc, 'note', [], p(5), '其他便签')
        await live.sync()
        states.push(signal.aborted)
        live.doc.getMap('shapes').delete(note)
        erase(live.doc, 50)
        await live.sync()
        states.push(signal.aborted)
        return { text: '迟到的旧转录' }
      })
      const events = await a(chat, query)
      assert.deepEqual(states, [false, true])
      assert.doesNotMatch(JSON.stringify(events), /迟到的旧转录/)
      const stopped = events.at(-1).done
      assert.match(stopped.data.error, /笔迹已变更/)
      assert.equal(stopped.body, '')
      assert.equal(stopped.data.ink, undefined)
      assert.equal(stopped.data.document, undefined)
      const saved = await a(base + '/threads/' + events[0].thread)
      assert.doesNotMatch(JSON.stringify(saved), /迟到的旧转录/)
      assert.equal((await a(preview, { resource, strokes: [next] })).strokes.length, 1)
    },
  )
})
