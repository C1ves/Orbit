import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { get } from 'node:http'
import { test } from 'node:test'
import * as Y from 'yjs'
import { fixture } from './fixture.mjs'
import { configure, intercept } from './upstream.mjs'
import { login, room, pendingEdit } from './pi-session.mjs'

const original = '上午九点、40 人、东门'
const edited = '下午四点、83 人、北门'
const doc = { key: 'document', title: '游园会须知', content: edited }
const draft = ({ call }) => call('draft_document', { title: doc.title, content: original, finish: true })
const proposals = ({ call }) =>
  call('propose_tasks', {
    items: [
      { title: '联系志愿者', acceptance: '确认人数' },
      { title: '布置场地', acceptance: '准备签到表' },
    ],
    finish: true,
  })

async function events(url, session) {
  const response = await new Promise((resolve, reject) =>
    get(url, { headers: { cookie: session.cookie } }, resolve).on('error', reject),
  )
  assert.equal(response.statusCode, 200)
  let body = ''
  const changed = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('missing project refresh')), 4000)
    response.setEncoding('utf8')
    response.on('data', (chunk) => {
      body += chunk
      if (body.includes('"changed":true')) {
        clearTimeout(timer)
        resolve(body)
      }
    })
    response.once('close', () => clearTimeout(timer))
  })
  return { changed, close: () => response.destroy() }
}

test('Pi conversation and output continuity across independent sessions', async (t) => {
  const stub = intercept()
  t.after(stub.reset)
  const f = await fixture()
  t.after(() => f.cleanup())
  const account = { name: 'initiator', password: randomUUID() }
  const a = await login(f, account, 'register')
  const b = await login(f, account)
  const teammate = await login(f, { name: 'peer', password: randomUUID() }, 'register')
  const { id } = await a('/projects', { name: '游园会' })
  const model = await configure(f.db, id)
  const project = '/projects/' + id
  const base = project + '/assistant'
  const threadPath = (thread) => base + '/threads/' + thread
  const messagePath = (thread, message) => threadPath(thread) + '/messages/' + message
  const { code } = await a(project + '/invites', {})
  await teammate('/projects/join', { code })
  const params = { model, receiver: model + ':1', acceptedReceiver: model + ':1', scope: 'project' }
  const chat = async (text, respond, extra = {}, api = a) => {
    stub.respond(respond ?? (() => ({ text: '收到' })))
    const events = await api(base + '/chat', { ...params, text, ...extra })
    const answer = events.at(-1).done
    assert.ok(answer && !answer.data.error, JSON.stringify(events.at(-1)).slice(-240))
    return { ...events[0], answer }
  }

  await t.test('61 turns survive a restart, paginate without gaps and remain deletable', async () => {
    const { thread, user, answer } = await chat('首轮未发布草稿', draft)
    const samples = []
    for (let n = 2; n <= 61; n++) {
      await chat(
        '第' + n + '轮，请再核对场地与人员安排',
        ({ messages, tools }) => {
          if (n === 31 || n === 61)
            samples.push({
              round: n,
              messages: messages.length,
              bytes: Buffer.byteLength(JSON.stringify({ messages, tools })),
            })
          return { text: '请核对志愿者分组、现场引导、签到和应急安排。'.repeat(24) }
        },
        { thread },
      )
    }
    assert.ok(samples.every((s) => s.messages <= 26 && Math.ceil(s.bytes / 2) < 64000 - 8192))
    assert.equal(samples[0].messages, samples[1].messages)
    assert.equal(samples[0].bytes, samples[1].bytes)
    t.diagnostic('Intercepted provider messages + tool schemas: ' + JSON.stringify(samples))
    await f.restart()
    const fresh = await login(f, account)
    const records = await f.db.query('SELECT id FROM chat_messages WHERE thread=$1 ORDER BY id', [
      thread,
    ])
    assert.equal(records.rowCount, 122)
    const path = threadPath(thread)
    const head = await fresh(path)
    assert.equal(head.items.length, 30)
    assert.equal(head.next, head.items[0].id)
    const all = [...head.items]
    let next = head.next
    while (next !== null) {
      const page = await fresh(path + '?limit=11&before=' + next)
      assert.ok(page.items.length > 0 && page.items.length <= 11)
      assert.ok(page.next === null || page.next < next)
      all.unshift(...page.items)
      next = page.next
    }
    assert.deepEqual(
      all.map((m) => m.id),
      records.rows.map((m) => m.id),
    )
    assert.equal(all[0].id, user.id)
    assert.equal(all[1].id, answer.id)
    assert.equal(all[1].data.document.content, original)
    const requests = []
    await chat(
      '请回查最早那稿',
      ({ messages, call, results }) => {
        requests.push(JSON.stringify(messages))
        return results.length ? { text: '已核对' } : call('read_history')
      },
      { thread },
      fresh,
    )
    assert.equal(requests.length, 2)
    assert.ok(!requests[0].includes(original))
    assert.ok(requests[1].includes(original))
    await fresh(messagePath(thread, answer.id) + '/outputs', { ...doc, revision: 0 })
    await fresh(path, undefined, 200, 'DELETE')
    await b(path, undefined, 404)
    assert.equal(
      (await f.db.query('SELECT id FROM chat_messages WHERE thread=$1', [thread])).rowCount,
      0,
    )
    assert.equal(
      (await f.db.query('SELECT message FROM chat_outputs WHERE message=$1', [answer.id])).rowCount,
      0,
    )
  })

  await t.test(
    'an immediate follow-up sends exactly the selected version and no implicit edits',
    async () => {
      const { thread, answer } = await chat('请写通知', draft)
      const reference = { message: answer.id, ...doc }
      const requests = []
      const capture = ({ messages, prompt }) => {
        requests.push({ prompt, sent: JSON.stringify(messages) })
        return { text: requests.length === 1 ? edited : '本轮完成' }
      }
      const follow = await chat('请根据我刚改的这一版提取时间和人数', capture, { thread, reference })
      assert.ok(requests[0].prompt.includes(edited))
      assert.ok(!requests[0].sent.includes(original))
      assert.deepEqual(follow.user.data.reference, {
        message: answer.id,
        key: doc.key,
        title: doc.title,
      })
      await chat('不附带私稿', capture, { thread })
      assert.ok(!requests[1].sent.includes(edited))
      const source = messagePath(thread, answer.id)
      const saved = await a(source + '/outputs', { ...doc, revision: 0 })
      assert.equal(saved.revision, 1)
      const reread = await b(source)
      assert.equal(reread.data.document.content, original)
      assert.deepEqual(reread.outputs, [saved])
      await chat(
        '不附带私稿，查历史',
        ({ call, results, ...rest }) => (results.length ? capture(rest) : call('read_history')),
        { thread },
      )
      assert.ok(!requests[2].sent.includes(edited))
      const body = { ...params, text: '继续', reference, thread }
      await a(base + '/chat', { ...body, scope: 'message' }, 403)
      await teammate(base + '/chat', body, 404)
      const other = await chat('另起一篇', draft)
      await a(base + '/chat', { ...body, thread: other.thread }, 404)
      await f.db.query('UPDATE ai_models SET revision=2,receiver_revision=2 WHERE id=$1', [model])
      await a(base + '/chat', { ...body, receiver: model + ':2', acceptedReceiver: model + ':2' }, 403)
      await f.db.query('UPDATE ai_models SET revision=1,receiver_revision=1 WHERE id=$1', [model])
      const board = await teammate(project + '/board')
      assert.ok(!board.resources.some((r) => r.name === doc.title))
    },
  )

  await t.test('private drafts race safely and publishing is idempotent on both devices', async () => {
    const { thread, answer } = await chat('给我一份普通答复', () => ({ text: original }))
    const source = messagePath(thread, answer.id)
    const output = source + '/outputs'
    const first = { ...doc, revision: 0 }
    await teammate(source, undefined, 404)
    await teammate(output, first, 404)
    const privateDraft = await a(output, first)
    assert.deepEqual(await b(output, first), privateDraft)
    const conflict = await b(output, { ...first, content: '另一端的改稿' }, 409)
    assert.doesNotMatch(JSON.stringify(conflict), /请求标识/)
    assert.deepEqual((await b(source)).outputs, [privateDraft])
    const publish = { ...privateDraft, publish: true }
    const [left, right] = await Promise.all([a(output, publish), b(output, publish)])
    assert.deepEqual(left, right)
    assert.deepEqual(await a(output, publish), left)
    assert.deepEqual(
      await b(output, { key: 'document', revision: 0, content: original, publish: true }),
      left,
    )
    assert.ok(left.resource)
    await b(output, { ...publish, content: '迟到的旧版' }, 409)
    assert.deepEqual((await b(source)).outputs, [left])
    const board = await teammate(project + '/board')
    const created = board.resources.filter((r) => r.name === doc.title)
    assert.deepEqual(
      created.map((r) => r.id),
      [left.resource],
    )
    const y = new Y.Doc()
    const latest = '同事改成下午六点、南门'
    y.getText('source').insert(0, latest)
    await f.db.query('UPDATE resources SET snapshot=$1,revision=revision+1 WHERE id=$2', [
      Buffer.from(Y.encodeStateAsUpdate(y)),
      left.resource,
    ])
    y.destroy()
    const reference = { message: answer.id, key: 'document' }
    const requests = []
    await chat(
      '按共享版核对',
      ({ prompt }) => {
        requests.push(prompt)
        return { text: '收到' }
      },
      { thread, reference },
      b,
    )
    assert.ok(requests[0].includes(latest))
    assert.ok(!requests[0].includes(edited))
    const live = await room(f, teammate, id, left.resource)
    try {
      await pendingEdit(f, left.resource, async () => {
        const text = live.doc.getText('source')
        text.delete(0, text.length)
        text.insert(0, '另一端改到下午七点、图书馆')
        await live.sync()
        const captured = []
        await chat(
          '按协作中的最新版本核对',
          ({ prompt }) => {
            captured.push(prompt)
            return { text: '收到' }
          },
          { thread, reference },
          b,
        )
        assert.match(captured[0], /下午七点、图书馆/)
        assert.ok(!captured[0].includes(latest))
      })
    } finally {
      await live.close()
    }
    await b(
      base + '/chat',
      { ...params, thread, text: '继续', reference: { ...reference, ...doc } },
      409,
    )
  })

  await t.test(
    'edited proposals are independent and retain a single real task across retries',
    async () => {
      const { thread, answer } = await chat('准备任务', proposals)
      const [first, second] = answer.data.items
      const source = messagePath(thread, answer.id)
      const output = source + '/outputs'
      const change = { key: first.key, title: '联系五名志愿者', acceptance: '五人回执' }
      const reference = { message: answer.id, key: first.key }
      const payloads = []
      const capture = ({ prompt }) => {
        payloads.push(prompt)
        return { text: '收到' }
      }
      await chat('按选中的建议核对', capture, { thread, reference: { ...reference, ...change } })
      assert.match(payloads.at(-1), /联系五名志愿者.*五人回执/)
      const command = { ...change, revision: 0, publish: true }
      const [x, y] = await Promise.all([a(output, command), b(output, command)])
      assert.ok(x.task)
      assert.deepEqual(x, y)
      assert.deepEqual(await b(output, command), x)
      assert.deepEqual(await b(output, { ...first, revision: 0, publish: true }), x)
      await a(output, { ...second, title: '', revision: 0, publish: true }, 400)
      assert.deepEqual((await b(source)).outputs, [x])
      await b(output, { ...second, revision: 0, publish: true })
      const board = await teammate(project + '/board')
      assert.equal(board.tasks.length, 2)
      const task = board.tasks.find((t) => t.id === x.task)
      assert.equal(task.due, null)
      assert.ok(task.num)
      assert.equal(task.title, change.title)
      assert.equal(task.acceptance, change.acceptance)
      assert.deepEqual(Object.keys(task.origin).sort(), ['label', 'uid'])
      const ownerCopy = (await b(project + '/board')).tasks.find((t) => t.id === x.task)
      assert.equal(ownerCopy.origin.message, answer.id)
      assert.equal(ownerCopy.origin.thread, thread)
      const refresh = project + '/tasks/' + x.task + '/summary'
      assert.deepEqual((await teammate(refresh)).tasks[0].origin, task.origin)
      assert.deepEqual((await b(refresh)).tasks[0].origin, ownerCopy.origin)
      await teammate(source, undefined, 404)
      const taskPath = project + '/tasks/' + x.task
      const updated = await a(taskPath, { ...task, title: '联系八名志愿者' }, 200, 'PATCH')
      await chat('按最新任务核对', capture, { thread, reference }, b)
      assert.match(payloads.at(-1), /联系八名志愿者/)
      await a(taskPath, { version: updated.version }, 200, 'DELETE')
      await b(base + '/chat', { ...params, text: '继续', thread, reference }, 404)
    },
  )

  await t.test('simultaneous edits fail visibly and a reviewed local copy can be saved', async () => {
    const { thread, answer } = await chat('并发改稿', draft)
    const source = messagePath(thread, answer.id)
    const target = source + '/outputs'
    const [x, y] = await Promise.all(
      [a, b].map((device, i) =>
        device(target, { ...doc, content: '第' + i + '稿', revision: 0 }, [200, 409]),
      ),
    )
    const result = [x, y].find((r) => r.revision)
    const refusal = [x, y].find((r) => r.message)
    assert.equal(result.revision, 1)
    assert.match(refusal.message, /核对/)
    const current = (await a(source)).outputs[0]
    assert.deepEqual(current, result)
    const revised = await b(target, { ...current, content: '已核对保留本地稿' })
    assert.equal(revised.revision, 2)
    assert.deepEqual((await a(source)).outputs, [revised])
    const published = await a(target, { ...revised, publish: true })
    assert.ok(published.resource)
    await b(target, { ...revised, publish: true, content: '不同改稿' }, 409)
    await f.restart()
    const fresh = await login(f, account)
    assert.deepEqual((await fresh(source)).outputs, [published])
  })

  await t.test(
    'legacy plain replies require a real old operation for this project and account',
    async () => {
      const { thread, answer } = await chat('旧浏览器普通文档', () => ({ text: original }))
      const source = messagePath(thread, answer.id)
      const legacyKey = randomUUID()
      const stored = await a(project + '/resources', {
        key: legacyKey,
        kind: 'doc',
        name: doc.title,
        content: edited,
      })
      const unrelated = await teammate(project + '/resources', {
        key: legacyKey,
        kind: 'doc',
        name: doc.title,
        content: edited,
      })
      assert.notEqual(stored.id, unrelated.id)
      assert.equal((await b(source)).outputs, undefined)
      const request = { ...doc, revision: 0, legacyKey }
      const restored = await a(source + '/outputs', request)
      assert.equal(restored.resource, stored.id)
      assert.deepEqual(await b(source + '/outputs', request), restored)
      assert.deepEqual((await b(source)).outputs, [restored])
      const second = await chat('同名旧文档', () => ({ text: original }))
      const target = messagePath(second.thread, second.answer.id) + '/outputs'
      await a(target, request, 409)
      const missing = await a(target, { ...request, legacyKey: randomUUID() })
      assert.equal(missing.resource, undefined)
    },
  )

  await t.test('a delayed autosave cannot erase or duplicate a completed publish', async () => {
    const { thread, answer } = await chat('发布同时自动保存', draft)
    const source = messagePath(thread, answer.id)
    const output = source + '/outputs'
    const baseline = await a(output, { ...doc, revision: 0, content: '待定稿' })
    const candidate = { ...doc, revision: baseline.revision }
    const request = { ...candidate, publish: true }
    const [saved, published] = await Promise.all([a(output, candidate), b(output, request)])
    assert.ok(published.resource)
    assert.ok(!saved.resource || saved.resource === published.resource)
    assert.deepEqual(await b(output, candidate), published)
    assert.deepEqual(await b(output, request), published)
    assert.deepEqual((await a(source)).outputs, [published])
    const conflicting = { ...candidate, content: '另一份迟到的新稿' }
    await a(output, conflicting, 409)
    const { rows } = await f.db.query(
      "SELECT result FROM operation_keys WHERE project=$1 AND operation='resource' AND key=$2",
      [id, answer.data.document.key],
    )
    assert.deepEqual(rows, [{ result: { id: published.resource } }])
  })

  await t.test('only the same account receives private message invalidations over SSE', async () => {
    const { thread, answer } = await chat('仅本人可见', draft)
    const url = f.address + '/api' + project + '/events'
    const own = await events(url, b)
    const team = await events(url, teammate)
    try {
      await a(messagePath(thread, answer.id) + '/outputs', { ...doc, revision: 0 })
      await chat('私聊第二次', null, { thread })
      await a(threadPath(thread), undefined, 200, 'DELETE')
      // A public event ordered after all three private events is the barrier.
      await a(project + '/invites', {})
      const [received, shared] = await Promise.all([own.changed, team.changed])
      assert.doesNotMatch(shared, /assistant-changed|仅本人可见|私聊第二次/)
      assert.ok(!received.includes(edited))
      const changes = received
        .split('\n\n')
        .filter((line) => line.startsWith('event: assistant-changed'))
        .map((event) => JSON.parse(event.split('data: ')[1]))
      assert.deepEqual(changes, [
        { thread, message: answer.id, origin: a.tab },
        { thread, origin: a.tab },
        { thread, deleted: true, origin: a.tab },
      ])
    } finally {
      own.close()
      team.close()
    }
  })
})
