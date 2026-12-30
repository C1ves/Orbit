import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { fixture } from './fixture.mjs'
import { login } from './pi-session.mjs'
import { configure, intercept } from './upstream.mjs'

test('read_history uses the same consent as recent turns and pages across one very long reply', async (t) => {
  const stub = intercept()
  t.after(stub.reset)
  const f = await fixture()
  t.after(() => f.cleanup())
  const api = await login(f, { name: 'recorder', password: randomUUID() }, 'register')
  const { id: project } = await api('/projects', { name: '历史核对' })
  const model = await configure(f.db, project)
  const base = '/projects/' + project + '/assistant'
  const receiver = model + ':1'
  const { id: uid } = (await api('/me')).user
  const create = async (title) =>
    (
      await f.db.query('INSERT INTO conversations(uid,project,title) VALUES($1,$2,$3) RETURNING id', [
        uid,
        project,
        title,
      ])
    ).rows[0].id
  const thread = await create('主会话')
  const record = async (body, scope, options = {}) =>
    (
      await f.db.query(
        "INSERT INTO chat_messages(thread,role,body,receiver,data,based_on_draft) VALUES($1,'assistant',$2,$3,$4,$5) RETURNING id",
        [
          options.thread ?? thread,
          body,
          options.receiver ?? receiver,
          { scope, ...options.data },
          !!options.draft,
        ],
      )
    ).rows[0].id
  await record('不可自动附带的项目讨论', 'discussion')
  await record('不可自动附带的另一个接收方', 'message', { receiver: model + ':0' })
  await record('不可自动附带的私有改稿复述', 'message', { draft: true })
  await record('旧版未知范围', 'legacy')
  const other = await record('另外会话', 'message', { thread: await create('另一个会话') })
  const approved = await record('明确选中的旧记录', 'project')
  const long = '长草稿开始' + '工作安排'.repeat(2200) + '长草稿结束'
  await record('中间摘要', 'message', { data: { document: { content: long } } })
  const lines = Array.from({ length: 31 }, (_, i) => '资料-' + i)
  for (const line of lines) await record(line, 'message')

  const page = base + '/threads/' + thread
  const first = await api(page + '?limit=7')
  await api(page + '?before=-1', undefined, 400)
  await api(page + '?limit=101', undefined, 400)
  const calls = []
  stub.respond(({ call, results, messages }) => {
    calls.push({ results, messages })
    if (!results.length) return call('read_history')
    const { next } = JSON.parse(results.at(-1))
    return next == null ? { text: '核对完成' } : call('read_history', { offset: next })
  })
  const events = await api(base + '/chat', {
    model,
    receiver,
    acceptedReceiver: receiver,
    thread,
    scope: 'message',
    text: '回查往期材料',
    history: [approved, other],
  })
  assert.equal(events.at(-1).done.body, '核对完成')
  const wire = JSON.stringify(calls.at(-1).messages)
  assert.doesNotMatch(wire, /不可自动附带|旧版未知范围|另外会话|中间摘要/)
  assert.ok(!JSON.stringify(calls[0].messages).includes('长草稿开始'))
  const pages = calls.at(-1).results.map((r) => JSON.parse(r))
  assert.ok(pages.length >= 4)
  assert.ok(pages.every((p) => p.text.length <= 4000))
  const text = pages.map((p) => p.text).join('')
  const expected = ['明确选中的旧记录', long, ...lines].map((s) => 'assistant ' + s + '\n').join('')
  assert.equal(text, expected)

  // Paging an older viewport must not repeat rows when another device appends.
  const rest = await api(page + '?limit=100&before=' + first.next)
  const snapshot = [...rest.items, ...first.items]
  assert.equal(snapshot.length, 37)
  assert.equal(new Set(snapshot.map((r) => r.id)).size, snapshot.length)
  assert.equal(snapshot.at(-1).body, lines.at(-1))
})
