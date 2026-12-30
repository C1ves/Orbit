import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { test } from 'node:test'
import { createCanvas, loadImage } from '@napi-rs/canvas'
import * as Y from 'yjs'
import { fixture } from './fixture.mjs'
import { configure, intercept, messagesWire } from './upstream.mjs'
import { login, pendingEdit, room } from './pi-session.mjs'
import { readInk, renderInk } from '../apps/api/src/pi/ink.ts'
import { supportsImages } from '../apps/api/src/pi/config.ts'

function shape(doc, kind, at, points, text = '') {
  const id = randomUUID()
  const data = new Y.Map()
  for (const [k, v] of Object.entries({ kind, at, w: 120, h: 100, points, fill: '#fff' })) data.set(k, v)
  data.set('text', new Y.Text(text))
  doc.getMap('shapes').set(id, data)
  return id
}
function pictures(messages) {
  return messages.flatMap((m) =>
    Array.isArray(m.content)
      ? m.content.filter((block) => block.type === 'image_url').map((block) => block.image_url.url)
      : [],
  )
}

test('Rendering keeps geometry independent of pan, zoom and adjacent labels, with bounded image sizes', async () => {
  const doc = new Y.Doc()
  const a = shape(doc, 'pen', { x: -160, y: -120 }, [0, 0, 40, 40])
  const b = shape(doc, 'pen', { x: -100, y: -60 }, [0, 0, 0, 20])
  shape(doc, 'note', { x: 500, y: 500 }, [], 'not an image')
  const first = readInk(doc, 1, [a, b])
  assert.deepEqual(readInk(doc, 1, [b, a]).ref, first.ref)
  const image = await renderInk(first)
  assert.equal(image.mimeType, 'image/png')
  const bitmap = await loadImage(Buffer.from(image.data, 'base64'))
  assert.equal(bitmap.width, 304)
  assert.equal(bitmap.height, 384)
  const ctx = createCanvas(bitmap.width, bitmap.height).getContext('2d')
  ctx.drawImage(bitmap, 0, 0)
  const red = (x, y) => ctx.getImageData(x, y, 1, 1).data[0]
  assert.ok(red(112, 112) < 60 && red(272, 312) < 60 && red(234, 200) > 250)
  const far = shape(doc, 'pen', { x: 1e8, y: 50 }, [0, 0, 0, 5])
  await assert.rejects(renderInk(readInk(doc, 1, [a, far])), /过大/)
  const malformed = shape(doc, 'pen', { x: 0, y: 0 }, [1, NaN])
  assert.throws(() => readInk(doc, 1, [malformed]), /坐标/)
  const image2 = await renderInk(readInk(doc, 1, [a, b]))
  assert.equal(image.data, image2.data)
  doc.destroy()
})

test('Pi receives current pen images with strict project, attachment, capability and persistence boundaries', async (t) => {
  const stub = intercept()
  t.after(stub.reset)
  const f = await fixture()
  let live
  t.after(async () => {
    await live?.close()
    await f.cleanup()
  })
  const a = await login(f, { name: 'reader', password: randomUUID() }, 'register')
  const b = await login(f, { name: 'writer', password: randomUUID() }, 'register')
  const project = (await a('/projects', { name: '只在完整项目内可见' })).id
  const model = await configure(f.db, project)
  const path = '/projects/' + project
  const api = path + '/assistant'
  const chat = api + '/chat'
  const preview = api + '/ink'
  const { resources } = await a(path + '/board')
  const resource = resources.find((r) => r.kind === 'canvas').id
  const other = (await b('/projects', { name: '独立空间' })).id
  const foreign = (await b('/projects/' + other + '/board')).resources.find(
    (r) => r.kind === 'canvas',
  ).id
  const query = {
    model,
    receiver: model + ':1',
    acceptedReceiver: model + ':1',
    text: '白板写了啥',
    scope: 'project',
    currentCanvas: resource,
  }
  const log = []
  const auto = ({ messages, results, call, tools }) => {
    log.push({ messages, results, tools })
    return results.length ? { text: '手写内容' } : call('read_canvas')
  }
  stub.respond(auto)
  await b(preview, { resource, strokes: [randomUUID()] }, [403, 404])
  await b('/projects/join', await a(path + '/invites', {}))
  live = await room(f, b, project, resource)
  const one = shape(live.doc, 'pen', { x: -50, y: -20 }, [0, 0, 10, 12, 15, 25], '隐蔽字段')
  const two = shape(live.doc, 'pen', { x: 20, y: 0 }, [0, 0, 20, 20])
  const label = shape(live.doc, 'note', { x: 80, y: 100 }, [], '不应进入选区的秘密便签')
  await live.saved()
  const { image, ...ink } = await a(preview, { resource, strokes: [one] })
  const direct = {
    model,
    receiver: query.receiver,
    acceptedReceiver: query.receiver,
    scope: 'message',
    ink,
    text: '转录笔迹',
  }
  await t.test(
    'wrong board, non-pen, duplicates, uploaded bytes, stale preview and text-only model all fail before dispatch',
    async () => {
      await a(preview, { resource: foreign, strokes: [one] }, 404)
      await a(preview, { resource: resources.find((r) => r.kind === 'doc').id, strokes: [one] }, 404)
      await a(preview, { resource, strokes: [label] }, 409)
      await a(preview, { resource, strokes: [one, one] }, 400)
      await a(preview, { ...ink, image }, 400)
      await a(chat, direct, 400)
      assert.equal((await a(api)).models[0].vision, undefined)
      await f.db.query(`UPDATE ai_models SET capabilities=capabilities || '{"vision":true}'::jsonb`)
      assert.equal((await a(api)).models[0].vision, true)
      await a(chat, { ...direct, ink: { ...ink, image } }, 400)
      await a(chat, { ...direct, ink: { ...ink, resource: foreign } }, 404)
      await a(chat, { ...direct, ink: { ...ink, strokes: [two] } }, 409)
      assert.equal(log.length, 0)
    },
  )
  await t.test(
    'official Flash hosts opt in without inferring vision from a display name or generic text test',
    () => {
      const vision = (host, upstream, stream = true) =>
        supportsImages('https://' + host, 'openai-completions', upstream, {
          basic: true,
          tools: true,
          stream,
        })
      assert.equal(vision('api.deepseek.com', 'deepseek-flash'), true)
      assert.ok(!vision('protocol.orbit.test', 'deepseek-flash'))
      assert.ok(!vision('api.deepseek.com', 'text'))
      assert.ok(!vision('api.deepseek.com', 'deepseek-flash', false))
      assert.ok(
        !supportsImages('https://api.deepseek.com', 'openai-completions', 'deepseek-flash', {
          basic: true,
          stream: true,
          tools: true,
          vision: false,
        }),
      )
    },
  )
  await t.test(
    'selection sends exactly the preview, no neighbouring data, and no image bytes in history or follow-up',
    async () => {
      let wire
      stub.respond(({ messages, tools, call }) => {
        wire = { messages, tools }
        return call('prepare_canvas_text', { text: '原文\n第二行' })
      })
      const response = await a(chat, direct)
      assert.deepEqual(pictures(wire.messages), ['data:image/png;base64,' + image])
      assert.doesNotMatch(JSON.stringify(wire.messages), /隐蔽字段|秘密便签|只在完整项目内可见|灵感白板/)
      assert.ok(!wire.tools.some((t) => t.function.name === 'read_canvas'))
      const answer = response.at(-1).done
      assert.equal(answer.body, '原文\n第二行')
      assert.equal(answer.data.ink.fingerprint, ink.fingerprint)
      assert.doesNotMatch(JSON.stringify(response), /iVBORw0KGgo/)
      const thread = response[0].thread
      const saved = await a(api + '/threads/' + thread)
      assert.doesNotMatch(JSON.stringify(saved), /iVBORw0KGgo/)
      assert.equal(saved.items.at(-1).data.ink.key, answer.data.ink.key)
      stub.respond(({ messages }) => {
        wire = { messages }
        return { text: '好的' }
      })
      await a(chat, { model, receiver: query.receiver, scope: 'message', text: '收到', thread })
      assert.equal(pictures(wire.messages).length, 0)
      assert.doesNotMatch(JSON.stringify(wire.messages), /iVBORw0KGgo/)
    },
  )
  await t.test(
    'ordinary read_canvas auto-includes the live whole board, even with unfinished database persistence',
    async () => {
      await pendingEdit(f, resource, async () => {
        const third = shape(live.doc, 'pen', { x: 30, y: 40 }, [0, 0, 15, 15])
        await live.sync()
        const full = await a(preview, { resource, strokes: [two, one, third] })
        assert.notEqual(full.image, image)
        stub.respond(auto)
        const done = (await a(chat, query)).at(-1).done
        assert.equal(done.data.error, undefined)
        assert.deepEqual(new Set(done.data.ink.strokes), new Set([one, two, third]))
        assert.deepEqual(pictures(log[0].messages), [])
        assert.deepEqual(pictures(log[1].messages), ['data:image/png;base64,' + full.image])
        assert.match(log[1].results[0], /秘密便签/)
        assert.doesNotMatch(log[1].results[0], /隐蔽字段|withText|graphics|objects|排版|iVBOR/)
        assert.equal(done.data.sources.length, 2)
      })
    },
  )
  await t.test(
    'a pen-only question is a reading task without an empty text list or object counts',
    async () => {
      const page = new Y.Doc()
      for (let i = 0; i < 28; i++) shape(page, 'pen', { x: i * 10, y: 0 }, [0, 0, 4, 12])
      const target = (
        await a(path + '/resources', {
          key: randomUUID(),
          name: '会议速记',
          kind: 'canvas',
        })
      ).id
      await f.db.query('UPDATE resources SET snapshot=$1 WHERE id=$2', [
        Buffer.from(Y.encodeStateAsUpdate(page)),
        target,
      ])
      page.destroy()
      const done = (await a(chat, { ...query, currentCanvas: target })).at(-1).done
      assert.equal(done.data.error, undefined)
      assert.equal(done.data.ink.strokes.length, 28)
      const { messages, tools, results } = log.at(-1)
      assert.equal(pictures(messages).length, 1)
      const instruction = messages[0].content
      const description = tools.find((t) => t.function.name === 'read_canvas').function.description
      assert.match(instruction, /逐行.*原文/)
      assert.match(description, /附图/)
      assert.doesNotMatch(instruction + description + results[0], /排版|可读文字|文字条目/)
      assert.deepEqual(JSON.parse(results[0]), {
        boards: [{ resource: target, name: '会议速记', handwriting: '见附图' }],
      })
    },
  )
  await t.test('oversized ink does not hide readable notes or claim there is an image', async () => {
    const far = shape(live.doc, 'pen', { x: 50000, y: 30 }, [0, 0, 15, 20])
    await live.sync()
    try {
      const done = (await a(chat, query)).at(-1).done
      assert.equal(done.data.error, undefined)
      assert.equal(done.data.ink, undefined)
      const last = log.at(-1)
      assert.equal(pictures(last.messages).length, 0)
      assert.match(last.results[0], /秘密便签/)
      assert.match(last.results[0], /范围过大/)
      assert.doesNotMatch(last.results[0], /见附图/)
    } finally {
      live.doc.getMap('shapes').delete(far)
      await live.sync()
    }
  })
  await t.test(
    'a two-board comparison has both sources but no ambiguous write-back target',
    async () => {
      const second = (
        await a(path + '/resources', {
          key: randomUUID(),
          name: '备用方案',
          kind: 'canvas',
        })
      ).id
      const saved = new Y.Doc()
      shape(saved, 'pen', { x: 10, y: 20 }, [0, 0, 70, 10])
      await f.db.query('UPDATE resources SET snapshot=$1 WHERE id=$2', [
        Buffer.from(Y.encodeStateAsUpdate(saved)),
        second,
      ])
      saved.destroy()
      let wire
      stub.respond(({ call, messages, results }) => {
        if (!results.length) return call('read_canvas')
        if (results.length === 1) return call('read_canvas', { resource: second })
        wire = messages
        return { text: '两块白板各有一组笔迹。' }
      })
      const done = (await a(chat, { ...query, text: '比较两块白板' })).at(-1).done
      assert.equal(done.data.error, undefined)
      assert.equal(done.data.ink, undefined)
      assert.equal(new Set(pictures(wire)).size, 2)
      assert.deepEqual(new Set(done.data.sources.map((s) => s.id)), new Set([resource, second]))
    },
  )
  await t.test('Messages protocol includes the PNG in the matching tool_result block', async (sub) => {
    await f.db.query('UPDATE ai_connections SET messages=chat')
    await f.db.query("UPDATE ai_models SET protocol='anthropic-messages'")
    try {
      const wire = messagesWire(sub, 'read_canvas', {}, '明天')
      const done = (await a(chat, query)).at(-1).done
      assert.equal(done.data.error, undefined)
      assert.equal(wire.length, 2)
      const block = wire[1].messages.at(-1).content[0]
      assert.equal(block.type, 'tool_result')
      assert.equal(block.tool_use_id, 'call_lookup')
      const picture = block.content.find((c) => c.type === 'image')
      assert.equal(picture.source.media_type, 'image/png')
      assert.match(picture.source.data, /^iVBOR/)
    } finally {
      await f.db.query("UPDATE ai_models SET protocol='openai-completions'")
    }
  })
  await t.test(
    'a moved or deleted stroke invalidates the preview, a change to an unselected stroke does not',
    async () => {
      const map = live.doc.getMap('shapes')
      map.get(two).set('at', { x: 100, y: 114 })
      await live.sync()
      assert.equal((await a(preview, ink)).image, image)
      map.get(one).set('at', { x: 101, y: 82 })
      await live.sync()
      await a(preview, ink, 409)
      await a(chat, direct, 409)
      map.delete(one)
      await live.sync()
      await a(preview, ink, 409)
    },
  )
  await t.test(
    'the same authorized strokes re-render from persisted Yjs state after a database and API restart',
    async () => {
      const before = await a(preview, { resource, strokes: [two] })
      for (let i = 0; i < 80; i++) {
        const { rows } = await f.db.query('SELECT snapshot FROM resources WHERE id=$1', [resource])
        const stored = new Y.Doc()
        if (rows[0].snapshot) Y.applyUpdate(stored, rows[0].snapshot)
        const objects = stored.getMap('shapes')
        const latest = objects.has(two) && !objects.has(one) && objects.get(two).get('at').x === 100
        stored.destroy()
        if (latest) break
        if (i === 79) assert.fail('last edit never persisted')
        await delay(50)
      }
      await live.close()
      live = undefined
      await f.restart()
      const after = await a(preview, { resource, strokes: [two], fingerprint: before.fingerprint })
      assert.deepEqual(after, before)
    },
  )
})
