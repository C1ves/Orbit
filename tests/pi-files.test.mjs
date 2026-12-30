import { test } from 'node:test'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { createCanvas, loadImage, PDFDocument } from '@napi-rs/canvas'
import { fixture } from './fixture.mjs'
import { login } from './pi-session.mjs'
import { configure, intercept, messagesWire } from './upstream.mjs'

function poster() {
  const canvas = createCanvas(320, 160)
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#2255bb'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.fillStyle = '#fff'
  ctx.font = '22px "Microsoft YaHei", "WenQuanYi Zen Hei", "Noto Sans CJK JP", sans-serif'
  ctx.fillText('接待台 7:30', 40, 90)
  return canvas
}

function plan(text) {
  const doc = new PDFDocument()
  for (const line of ['仅用于首页', text]) {
    const ctx = doc.beginPage(320, 160)
    ctx.font = '24px "Microsoft YaHei", "WenQuanYi Zen Hei", "Noto Sans CJK JP", sans-serif'
    ctx.fillText(line, 35, 85)
    doc.endPage()
  }
  const page = doc.beginPage(320, 160)
  page.drawImage(poster(), 0, 0)
  doc.endPage()
  return doc.close()
}

const imageUrls = (messages) =>
  messages.flatMap((m) =>
    Array.isArray(m.content)
      ? m.content.flatMap((item) => (item.type === 'image_url' ? [item.image_url.url] : []))
      : [],
  )
const names = (call) => (call.tools ?? []).map((tool) => tool.function.name)
const read =
  (args) =>
  ({ call, results }) =>
    !results.length ? call('read_file', args) : { text: JSON.parse(results[0]).text || '已核对' }

test('Pi reads shared files through scoped, versioned, local tools', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'orbit-pi-files-'))
  process.env.ORBIT_UPLOADS = dir
  const localFetch = globalThis.fetch
  const stub = intercept()
  t.after(stub.reset)
  const f = await fixture()
  t.after(async () => {
    await f.cleanup()
    await rm(dir, { recursive: true, force: true })
  })
  const register = (name) => login(f, { name, password: randomUUID() }, 'register')
  const a = await register('files_a')
  const b = await register('review_b')
  const c = await register('outsider')
  const { id } = await a('/projects', { name: '阅读节' })
  const model = await configure(f.db, id)
  const root = '/projects/' + id
  const files = root + '/files'
  const chat = root + '/assistant/chat'
  await b('/projects/join', await a(root + '/invites', {}))
  const folder = async (name, parent = null) =>
    (await a(files + '/folders', { name, parent, key: randomUUID() })).id
  const upload = async (name, bytes, options = {}, path = files) => {
    const data = new FormData()
    data.append('file', new Blob([bytes]), name)
    const response = await localFetch(
      f.address + '/api' + path + '/upload?' + new URLSearchParams({ key: randomUUID(), ...options }),
      {
        method: 'POST',
        headers: { cookie: a.cookie, origin: f.address, 'x-orbit': '1' },
        body: data,
      },
    )
    const result = await response.json()
    assert.equal(response.status, 200, JSON.stringify(result))
    return result
  }
  const batch = (action, item, parent) =>
    a(files + '/batch', { action, ids: [item], parent, key: randomUUID() })
  const options = {
    model,
    receiver: model + ':1',
    acceptedReceiver: model + ':1',
    scope: 'message',
    text: '按授权资料核对',
  }
  const ask = async (body, respond, error = false) => {
    const calls = []
    stub.respond(async (args) => {
      calls.push(args)
      return await respond(args)
    })
    const events = await b(chat, { ...options, ...body })
    const answer = events.at(-1).done
    assert.ok(
      answer && !!answer.data.error === error,
      JSON.stringify(events.at(-1)).slice(0, 250) + ' ' + calls.at(-1)?.results.at(-1)?.slice(0, 180),
    )
    return {
      calls,
      answer,
      user: events[0].user,
      thread: events[0].thread,
      results: calls.at(-1).results,
    }
  }
  const top = await folder('活动资料')
  const nested = await folder('方案', top)
  const blocked = await upload('不在授权内.md', '保密标记-仅供组内参阅')
  const first = await upload('活动方案.pdf', plan('东门集合'), { parent: nested })
  const file = first.id
  const pinned = [{ file, version: first.version, page: 2 }]
  const whole = [{ file }]
  let second, original, comparison

  await t.test('an unmapped PDF glyph cannot make the whole conversation unsavable', async () => {
    // Skia emits a NUL in the extracted text for this Unicode noncharacter.
    const sample = await upload('缺字.pdf', plan('A\u{10ffff}B'))
    const done = await ask({ files: [{ file: sample.id, page: 2 }] }, read({ file: sample.id }))
    assert.match(JSON.parse(done.results[0]).text, /^A\s+B$/)
    const saved = await b(root + '/assistant/threads/' + done.thread)
    assert.equal(saved.items.length, 2)
  })

  await t.test('a PDF edition and page are the evidence, never just a matching name', async () => {
    original = await ask({ files: pinned, text: '集合地点？' }, read({ file }))
    const item = JSON.parse(original.results[0])
    assert.equal(item.text, '东门集合')
    assert.equal(item.version, first.version)
    assert.equal(item.page, 2)
    assert.equal(item.pages, 3)
    assert.equal(item.nextPage, 3)
    assert.equal(item.label, 'v1')
    assert.deepEqual(original.user.data.files, pinned)
    assert.deepEqual(original.answer.data.sources[0].file, pinned[0])
    assert.equal(original.answer.data.sources[0].revision, first.version)
    assert.doesNotMatch(
      JSON.stringify(original.calls),
      /仅用于首页|不在授权内|保密标记|storage|file_cleanup/,
    )
    assert.ok(!JSON.stringify(original.calls).includes(dir))
  })

  await t.test(
    'wider authorization rechecks the latest edition and compares the real second pages',
    async () => {
      second = await upload('活动方案.pdf', plan('北门集合'), {
        mode: 'update',
        target: file,
        base: first.version,
      })
      const latest = await ask(
        { thread: original.thread, files: whole, text: '再核对最新版' },
        read({ file, page: 2 }),
      )
      assert.match(JSON.stringify(latest.calls[0].messages), /东门集合/)
      assert.equal(JSON.parse(latest.results[0]).text, '北门集合')
      assert.equal(JSON.parse(latest.results[0]).version, second.version)
      assert.equal(latest.answer.data.sources[0].fileNumber, 2)
      comparison = await ask(
        { thread: original.thread, files: whole, text: '比较两版活动方案' },
        ({ call, results }) => {
          if (!results.length) return call('read_file', { file, history: true })
          const revisions = JSON.parse(results[0]).items
          if (results.length < 3)
            return call('read_file', { file, page: 2, version: revisions[results.length - 1].version })
          return call('draft_document', {
            title: '差异摘要',
            content: results
              .slice(1)
              .map((r) => JSON.parse(r).text)
              .join(' / '),
            finish: true,
          })
        },
      )
      const [history, current, old] = comparison.results.map((r) => JSON.parse(r))
      assert.deepEqual(
        history.items.map((r) => r.label),
        ['v2', 'v1'],
      )
      assert.deepEqual([current.text, old.text], ['北门集合', '东门集合'])
      assert.deepEqual(
        comparison.answer.data.sources.map((s) => [s.file.version, s.file.page, s.fileNumber]),
        [
          [second.version, 2, 2],
          [first.version, 2, 1],
        ],
      )
      const page = await b(root + '/assistant/threads/' + original.thread)
      assert.deepEqual(page.items[1].data.sources[0].file, pinned[0])
      assert.equal((await b(root + '/board')).resources.length, 2)
    },
  )

  await t.test(
    'revocation covers old prompts, automatic history, read_history, carry and previews',
    async () => {
      const thread = original.thread
      const inspect = ({ call, results, tools }) =>
        !results.length && tools.some((t) => t.function.name === 'read_history')
          ? call('read_history')
          : { text: '核对历史完毕' }
      const explicit = [original.user.id, original.answer.id, comparison.answer.id]
      const revoked = await ask({ thread, history: explicit }, inspect)
      assert.doesNotMatch(JSON.stringify(revoked.calls), /东门集合|北门集合|活动方案.pdf/)
      assert.ok(!names(revoked.calls[0]).includes('read_file'))
      const narrowed = await ask({ thread, history: explicit, files: pinned }, inspect)
      assert.match(JSON.stringify(narrowed.calls), /东门集合/)
      assert.doesNotMatch(JSON.stringify(narrowed.calls), /北门集合/)
      const reference = {
        message: comparison.answer.id,
        key: 'document',
        title: '私有草稿',
        content: '改写过的两版',
      }
      await b(chat, { ...options, thread, reference }, 403)
      await b(chat, { ...options, thread, reference, files: pinned }, 403)
      const follow = await ask({ thread, reference, files: whole }, ({ prompt }) => ({
        text: prompt.includes('改写过的两版') ? '读取成功' : '缺少改稿',
      }))
      assert.equal(follow.answer.body, '读取成功')
      await f.db.query('UPDATE ai_models SET revision=2,receiver_revision=2 WHERE id=$1', [model])
      const switched = await ask(
        {
          thread,
          receiver: model + ':2',
          acceptedReceiver: model + ':2',
          files: whole,
          history: explicit,
        },
        inspect,
      )
      assert.doesNotMatch(JSON.stringify(switched.calls), /北门集合|东门集合|改写过的两版/)
      await f.db.query('UPDATE ai_models SET revision=1,receiver_revision=1 WHERE id=$1', [model])
    },
  )

  await t.test(
    'a pinned revision and folder searches cannot be expanded by tool arguments',
    async () => {
      const narrow = await ask({ files: pinned }, ({ call, results }) => {
        if (!results.length) return call('read_file', { file, history: true })
        if (results.length === 1) return call('read_file', { file, version: second.version, page: 2 })
        if (results.length === 2) return call('read_file', { file: blocked.id })
        return { text: '未获授权' }
      })
      assert.deepEqual(
        JSON.parse(narrow.results[0]).items.map((r) => r.version),
        [first.version],
      )
      assert.match(narrow.results[1], /授权范围/)
      assert.match(narrow.results[2], /授权范围/)
      assert.doesNotMatch(JSON.stringify(narrow.calls), /北门集合|保密标记|不在授权内/)
      const implicit = await ask({ scope: 'project' }, ({ call, results }) =>
        results.length ? { text: '无共享文件访问权' } : call('search_project', { query: '不在授权内' }),
      )
      assert.ok(!names(implicit.calls[0]).some((name) => ['read_file', 'search_files'].includes(name)))
      assert.deepEqual(JSON.parse(implicit.results[0]).items, [])
      const allowed = await ask({ files: [{ folder: top }], scope: 'project' }, ({ call, results }) =>
        results.length ? { text: '已查找' } : call('search_files'),
      )
      assert.deepEqual(
        JSON.parse(allowed.results[0]).items.map((r) => r.file),
        [file],
      )
      assert.ok(names(allowed.calls[0]).includes('read_task'))
      assert.doesNotMatch(JSON.stringify(allowed.calls), /保密标记|不在授权内/)
    },
  )

  await t.test(
    'moving out of a grant, moving during a turn, trash and restore recheck access',
    async () => {
      const grants = [{ folder: top }]
      const old = await ask({ files: grants }, read({ file, page: 2 }))
      await batch('move', file, null)
      const moved = await ask({ files: grants, thread: old.thread }, ({ call, results }) =>
        results.length ? { text: '无资料' } : call('read_history'),
      )
      assert.doesNotMatch(JSON.stringify(moved.calls), /北门集合/)
      await batch('move', file, nested)
      const mid = await ask(
        { files: grants },
        async ({ call, results }) => {
          if (!results.length) return call('read_file', { file, page: 2 })
          await batch('move', file, null)
          return call('read_file', { file, page: 1 })
        },
        true,
      )
      assert.equal(mid.calls.length, 2)
      assert.match(mid.answer.data.error, /共享文件|授权范围/)
      assert.ok(!mid.answer.data.sources)
      await batch('trash', file)
      await b(chat, { ...options, files: pinned }, 404)
      await batch('restore', file)
      const restored = await ask({ files: pinned }, read({ file }))
      assert.equal(JSON.parse(restored.results[0]).text, '东门集合')
    },
  )

  await t.test('Markdown heading and continuation offsets lead to the exact source lines', async () => {
    const section = '## 物料\n' + '分工'.repeat(2100) + '\n尾部标记'
    const note = await upload('排班.md', '# 总览\n早期准备\n' + section)
    const markdown = await ask({ files: [{ file: note.id }] }, ({ call, results }) => {
      if (!results.length) return call('read_file', { file: note.id, heading: '物料' })
      const next = JSON.parse(results.at(-1)).next
      return next == null ? { text: '读完' } : call('read_file', { file: note.id, offset: next })
    })
    assert.equal(markdown.results.length, 2)
    assert.equal(markdown.results.map((r) => JSON.parse(r).text).join(''), section)
    assert.equal(markdown.answer.data.sources[0].file.line, 3)
    assert.equal(markdown.answer.data.sources[1].file.line, 4)
  })

  await t.test(
    'the agent can cross-check a project task and prepare a sourced proposal without writing it',
    async () => {
      const task = await a(root + '/tasks', { key: randomUUID(), title: '接待岗排班' })
      const checked = await ask(
        { files: [{ folder: 0 }], scope: 'project', text: '结合最新活动方案核对还缺哪些准备工作' },
        ({ call, results }) => {
          if (!results.length) return call('search_files', { query: '活动方案' })
          const current = JSON.parse(results[0]).items[0]
          if (results.length === 1) return call('read_file', { file: current.file, page: 2 })
          if (results.length === 2) return call('read_task', { task: task.id })
          const title = JSON.parse(results[1]).text + ' · ' + JSON.parse(results[2]).title
          return call('propose_tasks', { finish: true, items: [{ title, acceptance: '核对地点' }] })
        },
      )
      assert.equal(checked.answer.data.items[0].title, '北门集合 · 接待岗排班')
      assert.deepEqual(
        checked.answer.data.sources.map((s) => s.kind),
        ['file', 'task'],
      )
      assert.equal(checked.answer.data.sources[0].revision, second.version)
      assert.equal((await a(root + '/board')).tasks.length, 1)
      const lower = await ask(
        { thread: checked.thread, files: [{ folder: 0 }], history: [checked.answer.id] },
        () => ({ text: '只看附件' }),
      )
      assert.doesNotMatch(JSON.stringify(lower.calls), /接待岗排班|北门集合/)
      const invalid = await ask({ files: whole }, ({ call, results }) =>
        results.length ? { text: '缺少页码' } : call('read_file', { file, page: 9999 }),
      )
      assert.match(invalid.results[0], /共 3 页/)
      assert.deepEqual(invalid.answer.data.sources, [])
    },
  )

  await t.test('visual files send only the requested image or scan and never store pixels', async () => {
    const picture = await upload('接待台.png', poster().toBuffer('image/png'))
    for (const vision of [false, true]) {
      await f.db.query(
        "UPDATE ai_models SET capabilities=jsonb_set(capabilities,'{vision}',$1::jsonb) WHERE id=$2",
        [JSON.stringify(vision), model],
      )
      for (const at of [{ file: picture.id }, { file, page: 3 }]) {
        const visual = await ask({ files: [at] }, read(at))
        const part = JSON.parse(visual.results[0])
        const urls = imageUrls(visual.calls.at(-1).messages)
        assert.equal(urls.length, vision ? 1 : 0)
        assert.equal(part.imageAttached, vision)
        assert.ok(!JSON.stringify(visual.calls).includes('仅用于首页'))
        if (vision) {
          assert.match(urls[0], /^data:image\/png;base64,/)
          const image = await loadImage(Buffer.from(urls[0].split(',')[1], 'base64'))
          assert.ok(image.width > 0 && image.width <= 1280)
          assert.equal(visual.answer.data.sources[0].file.file, at.file)
          assert.equal(visual.answer.data.sources[0].file.page, at.page)
        } else {
          assert.match(part.limits, /不支持识图/)
          assert.deepEqual(visual.answer.data.sources, [])
        }
      }
    }
    const saved = await f.db.query(
      "SELECT count(*)::int AS n FROM chat_messages WHERE data::text LIKE '%base64%' OR body LIKE '%data:image%'",
    )
    assert.equal(saved.rows[0].n, 0)
  })

  await t.test('Messages pairs the authorized scan with its read_file tool result', async (sub) => {
    await f.db.query('UPDATE ai_connections SET messages=chat')
    await f.db.query(
      `UPDATE ai_models SET protocol='anthropic-messages',
      capabilities=jsonb_set(capabilities,'{vision}','true') WHERE id=$1`,
      [model],
    )
    try {
      const place = { file, version: first.version, page: 3 }
      const wire = messagesWire(sub, 'read_file', place, '第一版第三页')
      const done = (await b(chat, { ...options, files: [place] })).at(-1).done
      assert.equal(done.data.error, undefined)
      assert.deepEqual(done.data.sources[0].file, place)
      assert.equal(wire.length, 2)
      const result = wire[1].messages.at(-1).content[0]
      assert.equal(result.type, 'tool_result')
      assert.equal(result.tool_use_id, 'call_lookup')
      const picture = result.content.find((part) => part.type === 'image')
      assert.equal(picture.source.media_type, 'image/png')
      assert.match(picture.source.data, /^iVBOR/)
      assert.doesNotMatch(JSON.stringify(wire), /东门集合|北门集合|仅用于首页/)
    } finally {
      await f.db.query("UPDATE ai_models SET protocol='openai-completions' WHERE id=$1", [model])
    }
  })

  await t.test('revoking tool support mid-turn stops further outbound requests', async () => {
    const capability = (value) =>
      f.db.query(
        "UPDATE ai_models SET capabilities=jsonb_set(capabilities,'{tools}',$1::jsonb) WHERE id=$2",
        [JSON.stringify(value), model],
      )
    try {
      const stopped = await ask(
        { files: pinned },
        async ({ call }) => {
          await capability(false)
          return call('read_file', { file })
        },
        true,
      )
      assert.equal(stopped.calls.length, 1)
      assert.deepEqual(stopped.answer.data.sources, [])
    } finally {
      await capability(true)
    }
  })

  await t.test('global grant is explicit, paged and isolated from other projects', async () => {
    const other = (await a('/projects', { name: '其他项目' })).id
    const foreign = await upload('另一项目专属.txt', '不会外发', {}, '/projects/' + other + '/files')
    for (let n = 0; n < 21; n++) await upload('范围测试' + n + '.txt', '文本' + n)
    const grant = await ask({ files: [{ folder: 0 }] }, ({ call, results }) => {
      const offset = results.length ? JSON.parse(results.at(-1)).next : 0
      return offset == null ? { text: '核对完毕' } : call('search_files', { query: '范围测试', offset })
    })
    assert.deepEqual(
      grant.results.map((r) => JSON.parse(r).items.length),
      [20, 1],
    )
    assert.doesNotMatch(JSON.stringify(grant.calls), /另一项目专属|不会外发/)
    const crossed = await ask({ files: [{ folder: 0 }] }, ({ call, results }) =>
      results.length ? { text: '无权限' } : call('read_file', { file: foreign.id }),
    )
    assert.match(crossed.results[0], /授权范围/)
    await b(chat, { ...options, files: [{ file: foreign.id }] }, 404)
    await b(chat, { ...options, files: [{ file, version: foreign.version }] }, 404)
    await b(chat, { ...options, files: [{ folder: file }] }, 404)
  })

  await t.test(
    'admin outside project, tool-free model and disabled Pi cause zero provider calls',
    async () => {
      let count = 0
      stub.respond(() => {
        count++
        return { text: '意外访问' }
      })
      await f.db.query("UPDATE users SET admin=true WHERE name='outsider'")
      await c(chat, { ...options, files: pinned }, 404)
      await f.db.query(
        "UPDATE ai_models SET capabilities=jsonb_set(capabilities,'{tools}','false') WHERE id=$1",
        [model],
      )
      await b(chat, { ...options, files: pinned }, 400)
      await f.db.query("UPDATE ai_settings SET mode='off'")
      await b(chat, { ...options, files: whole }, 503)
      assert.ok((await b(files)).entries.some((e) => e.id === file))
      assert.equal(count, 0)
    },
  )
})
