import { test } from 'node:test'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { systemPrompt, userPrompt, conversation } from '../apps/api/src/pi/prompt.ts'
import { summary } from '../apps/api/src/pi/weekly.ts'
import { instructions } from '../apps/api/src/pi/skills.ts'
import { fixture } from './fixture.mjs'
import { run, meter, watchdog } from '../apps/api/src/pi/run.ts'
import { intercept, target, configure, report, revise, publish } from './upstream.mjs'

test('only authorized project scopes include a quoted current project name', () => {
  const project = '独立项目\n“乙组”'
  assert.equal(userPrompt('续写', [], 'message', project), '续写')
  assert.doesNotMatch(userPrompt('续写', [{ task: 1 }], 'message', project), /独立项目/)
  for (const scope of ['project', 'discussion']) {
    const prompt = userPrompt('续写', [], scope, project)
    assert.ok(prompt.includes(JSON.stringify(project)))
    assert.ok(prompt.endsWith('用户请求\n续写'))
  }
})
test('context includes only available capabilities and skill metadata', async () => {
  const guide = await instructions(['progress'])
  const limited = systemPrompt('Asia/Shanghai', 'message', [], '')
  assert.doesNotMatch(limited, /load_skill|进度报告|project_stats|request_access/)
  const project = systemPrompt(
    'Asia/Shanghai',
    'project',
    ['load_skill', 'request_access'],
    guide.catalog,
  )
  assert.match(project, /load_skill/)
  assert.doesNotMatch(project, /approvedAfterReturn|retrospective|compare_versions/)
  assert.match(guide.load('progress'), /approvedAfterReturn/)
  assert.throws(() => guide.load('editing'))
  const { recent, records } = conversation(
    [
      { role: 'user', data: {}, body: '旧'.repeat(500) },
      { role: 'assistant', data: { document: { content: '修订版' } }, body: '简要说明' },
    ],
    80,
  )
  assert.deepEqual(recent, [{ role: 'assistant', content: '修订版' }])
  assert.equal(records.length, 2)
})
test('progress renews inactivity deadline beyond a minute', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let expired = false
  const clock = watchdog(() => (expired = true))
  for (let i = 0; i < 8; i++) {
    t.mock.timers.tick(30000)
    clock.progress()
  }
  assert.equal(expired, false)
  t.mock.timers.tick(91000)
  assert.ok(expired)
  clock.close()
})
test('agent keeps streaming through 150 seconds of simulated progress', async (t) => {
  const stub = intercept()
  t.after(stub.reset)
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let count = 0
  stub.respond(() => {
    t.mock.timers.tick(30000)
    count++
    return { text: '段落' + count, finish: count === 5 ? 'stop' : 'length' }
  })
  const answer = await run({
    target,
    prompt: '续写',
    system: 'test',
    signal: new AbortController().signal,
    usage: meter(),
    authorize: async () => {},
    tools: [],
  })
  assert.equal(answer, '段落1段落2段落3段落4段落5')
})
test('native agent cancels, detects stalls and continues length-limited answers', async (t) => {
  const stub = intercept()
  t.after(stub.reset)
  const ctrl = new AbortController()
  const input = {
    target,
    prompt: 'test',
    system: 'test',
    signal: ctrl.signal,
    usage: meter(),
    authorize: async () => {},
    tools: [
      {
        name: 'sample',
        label: 'probe',
        description: 'probe',
        parameters: { type: 'object', properties: {} },
        execute: async () => ({ content: [{ type: 'text', text: 'unchanged' }], details: null }),
      },
    ],
  }
  let n = 0
  stub.respond(() => (++n < 6 ? { text: 'part' + n, finish: 'length' } : { text: 'done' }))
  assert.equal(await run(input), 'part1part2part3part4part5done')
  stub.respond(({ call }) => call('sample'))
  await assert.rejects(run(input), /重复查询/)
  await assert.rejects(run({ ...input, emit: () => ctrl.abort() }))
})
test('private conversations, actual tools, paging, proposals and unlimited calls', async (t) => {
  process.env.PI_MODE = 'off'
  const stub = intercept()
  t.after(stub.reset)
  const f = await fixture()
  t.after(() => f.cleanup())
  const auth = async (name) => {
    const r = await f.inject({
      method: 'POST',
      url: '/api/auth/register',
      headers: { origin: f.address, 'x-orbit': '1' },
      payload: { name, password: randomUUID() },
    })
    const cookie = r.headers['set-cookie'].split(';')[0]
    return async (path, payload, status = 200, method = payload ? 'POST' : 'GET') => {
      const res = await f.inject({
        method,
        url: '/api' + path,
        payload,
        headers: { origin: f.address, 'x-orbit': '1', cookie },
      })
      assert.equal(res.statusCode, status, res.body.slice(0, 200))
      return res.body
        .trim()
        .split('\n')
        .map((x) => JSON.parse(x))
    }
  }
  const api = await auth('initiator'),
    b = await auth('peer')
  const [{ id }] = await api('/projects', { name: '进度' })
  const model = await configure(f.db, id)
  const p = '/projects/' + id,
    base = p + '/assistant'
  const [{ code }] = await api(p + '/invites', {})
  await b('/projects/join', { code })
  await f.db.query('UPDATE ai_settings SET quota=1')
  let thread
  async function chat(text, handler = () => ({ text: '你好' }), extra = {}) {
    stub.respond(handler)
    const events = await api(base + '/chat', {
      thread,
      model,
      text,
      receiver: model + ':1',
      acceptedReceiver: model + ':1',
      scope: 'project',
      ...extra,
    })
    thread = events[0].thread
    const m = events.at(-1).done
    assert.ok(m, JSON.stringify(events.at(-1)))
    assert.ok(!m.data.error, JSON.stringify(events).slice(-600))
    assert.equal(events.map((e) => e.text || '').join(''), m.body)
    return { ...m, progress: events.filter((e) => e.progress).map((e) => e.progress) }
  }
  const greeting = await chat('你好')
  assert.equal(greeting.progress.length, 0)
  assert.match((await chat('汇报项目进展', report)).body, /暂无任务/)
  await b(base + '/threads/' + thread, null, 404)
  const [other] = await api('/projects', { name: '其他' })
  await api('/projects/' + other.id + '/assistant/threads/' + thread, null, 404)
  await f.db.query(
    "INSERT INTO tasks(project,num,title) SELECT $1,i,'任务'||i FROM generate_series(1,112) i",
    [id],
  )
  await f.db.query('UPDATE projects SET next_num=113 WHERE id=$1', [id])
  const response = await chat('帮我整理一份给老师看的进度报告', report)
  assert.match(response.body, /任务112/)
  assert.equal(response.data.sources.filter((x) => x.kind === 'task').length, 112)
  assert.ok(response.progress.length > 3)
  const short = await chat('压缩到 300 字，重点写延期原因，先别建任务', revise)
  assert.ok(short.body.length <= 300 && !short.data.items)
  const proposal = await chat('把这版整理成 Markdown，再把最后两条建议拆成任务给我看', publish)
  assert.equal(proposal.data.document.content, short.body)
  assert.equal(proposal.data.items.length, 2)
  const [board] = await api(p + '/board')
  assert.equal(board.tasks.length, 112)
  const { id: uid, name: assigneeName } = (await api('/me'))[0].user
  await api(
    p + '/tasks/' + board.tasks[0].id,
    { ...board.tasks[0], title: '已修改', assignee: uid, acceptance: '归入资料夹 B' },
    200,
    'PATCH',
  )
  const diff = await chat('跟刚才相比有什么变化', ({ results, call }) =>
    results.length
      ? { text: JSON.parse(results[0]).title }
      : call('read_task', { task: board.tasks[0].id }),
  )
  assert.match(diff.body, /已修改/)
  const scoped = await chat(
    '它为什么被退回？',
    ({ tools, call, results }) => {
      const names = tools.map((t) => t.function.name)
      assert.ok(!names.includes('project_stats') && !names.includes('read_comments'))
      if (!results.length) return call('read_task', { task: board.tasks[0].id })
      const task = JSON.parse(results[0])
      assert.equal(task.assigneeName, assigneeName)
      assert.equal(task.acceptance, '归入资料夹 B')
      assert.equal(task.createdFrom, undefined)
      return { text: task.title + ' '.repeat(58) + task.assigneeRef }
    },
    { scope: 'message', attachments: [{ task: board.tasks[0].id }] },
  )
  assert.equal(scoped.body, '已修改' + ' '.repeat(58) + assigneeName)
  assert.equal(scoped.data.sources[0].taskRead.via, 'read_task')
  assert.equal(scoped.data.sources[0].taskRead.usedAssigneeRef, true)
  const selected = board.tasks[0].id
  const attach = { scope: 'message', attachments: [{ task: selected }] }
  await f.db.query('UPDATE tasks SET assignee=NULL,version=version+1 WHERE id=$1', [selected])
  const activity = await chat(
    '查看活动',
    ({ call, results }) => {
      if (!results.length) return call('task_activity', { task: selected })
      const { current } = JSON.parse(results[0])
      assert.equal(current.assigneeName, null)
      return { text: current.assigneeRef }
    },
    attach,
  )
  assert.equal(activity.body, '未分配')
  assert.equal(activity.data.sources[0].taskRead.via, 'task_activity')
  assert.equal(activity.data.sources[0].revision, scoped.data.sources[0].revision + 1)
  const unauthorized = await chat(
    '核对未附带的任务',
    ({ results, call }) => {
      if (!results.length) return call('read_task', { task: board.tasks[1].id })
      assert.match(results[0], /需要授权/)
      return { text: '{{assignee:' + board.tasks[1].num + '}}' }
    },
    attach,
  )
  assert.match(unauthorized.body, /^无法核实/)
  assert.deepEqual(unauthorized.data.sources, [])
  const drafts = await chat(
    '按讨论整理草稿和建议',
    ({ call, results }) => {
      if (!results.length) return call('read_comments', { task: selected })
      const { current } = JSON.parse(results[0])
      if (results.length === 1)
        return call('draft_document', { title: '稿', content: current.assigneeRef })
      return call('propose_tasks', {
        items: [{ title: '跟进', acceptance: current.assigneeRef }],
        finish: true,
      })
    },
    { scope: 'discussion' },
  )
  assert.equal(drafts.data.document.content, '未分配')
  assert.equal(drafts.data.items[0].acceptance, '未分配')
  assert.equal(drafts.data.sources[0].taskRead.via, 'read_comments')
  await f.db.query("UPDATE project_pi SET skills='{}'")
  for (let i = 0; i < 32; i++) assert.match((await chat('你好')).body, /你好/)
  assert.ok((await f.db.query('SELECT count(*) FROM ai_calls')).rows[0].count > 30)
  const [history] = await api(base + '/threads/' + thread + '?limit=100')
  assert.ok(history.items.length > 60)
  await f.db.query('UPDATE tasks SET assignee=$2 WHERE project=$1 AND num=1', [id, uid])
  await f.db.query("UPDATE tasks SET state='done',due='2025-12-31' WHERE project=$1 AND num=1", [id])
  await f.db.query(
    "INSERT INTO task_events(task,version,actor,action,current,created) SELECT id,8,$2,CASE num WHEN 1 THEN 'approve' ELSE 'return' END,state,'2025-12-31 16:30:00+00' FROM tasks WHERE project=$1 AND num IN (1,2)",
    [id, uid],
  )
  const metrics = await summary(f.db, id, 'Asia/Shanghai', '2026-01-01', '2026-12-31')
  assert.equal(metrics.completed, 1)
  assert.equal(metrics.unfinished, metrics.total - 1)
  assert.equal(metrics.items[0].assigneeName, assigneeName)
  assert.equal(metrics.returned, 1)
  assert.equal(metrics.approvedAfterReturn, 0)
  assert.equal(metrics.items[0].approved, '2026-01-01')
  assert.equal(metrics.items[0].lateDelivery, true)
  assert.equal(metrics.items[0].overdue, false)
  await api(base + '/threads/' + thread, undefined, 200, 'DELETE')
  await api(base + '/threads/' + thread, null, 404)
})
