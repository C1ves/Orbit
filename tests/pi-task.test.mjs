import { test } from 'node:test'
import assert from 'node:assert/strict'
import { TurnSources } from '../apps/api/src/pi/taskFacts.ts'
import { systemPrompt } from '../apps/api/src/pi/prompt.ts'
import { meter, run } from '../apps/api/src/pi/run.ts'
import { messagesWire, target } from './upstream.mjs'

const task = {
  id: 71,
  num: 2,
  version: 5,
  state: 'doing',
  title: '核对交付',
  assigneeName: '成员 A',
}

test('assignee references survive every stream boundary and cannot resolve another task or turn', () => {
  const sources = new TurnSources()
  const { assigneeRef } = sources.record(task, 'read_task')
  const text = '负责人' + assigneeRef + '，备注 {{date}}，示例 {'
  const expected = '负责人成员 A，备注 {{date}}，示例 {'
  for (let i = 0; i <= text.length; i++) {
    const first = sources.push(text.slice(0, i))
    assert.doesNotMatch(first, /\{\{assignee/)
    assert.equal(first + sources.push(text.slice(i)) + sources.flush(), expected)
  }
  assert.equal([...text].map((c) => sources.push(c)).join('') + sources.flush(), expected)
  assert.equal(sources.hits[0].taskRead.usedAssigneeRef, true)
  assert.equal(sources.render('{{assignee:71}}'), '无法核实')
  assert.equal(new TurnSources().render(assigneeRef), '无法核实')
})

test('search, a verified row and a later reassignment keep one accurate source', () => {
  const sources = new TurnSources()
  const hit = {
    kind: 'task',
    id: task.id,
    num: task.num,
    name: task.title,
    revision: 5,
    snippet: '旧人名',
  }
  sources.add(hit)
  assert.equal(sources.hits[0].taskRead, undefined)
  const { assigneeRef } = sources.record(task, 'read_task')
  sources.add(hit)
  assert.equal(sources.render(assigneeRef), '成员 A')
  sources.add({ ...hit, revision: 6 })
  assert.equal(sources.render(assigneeRef), '无法核实')
  sources.record({ ...task, version: 6, assigneeName: '成员 B' }, 'task_activity')
  sources.record(task, 'read_task')
  assert.equal(sources.render(assigneeRef), '成员 B')
  sources.record({ ...task, version: 7, assigneeName: null }, 'project_stats')
  assert.equal(sources.render(assigneeRef), '未分配')
  assert.equal(sources.hits.length, 1)
  assert.equal(sources.hits[0].revision, 7)
  assert.equal(sources.hits[0].snippet, '')
  assert.equal(sources.hits[0].taskRead.via, 'project_stats')
})

test('the system prompt follows the actual tool set and keeps runtime facts last', () => {
  const build = (...tools) => systemPrompt('Asia/Shanghai', 'message', tools, '隐藏技能')
  assert.doesNotMatch(build(), /assigneeRef|read_task|request_access|隐藏技能/)
  const limited = build('read_task', 'task_activity')
  assert.match(limited, /assigneeRef/)
  assert.doesNotMatch(limited, /project_stats|read_comments|search_project|load_skill|隐藏技能/)
  assert.equal(limited, build('task_activity', 'read_task', 'read_task'))
  assert.match(limited, /仅当前消息、获准历史与明确附带的资料$/)
})

test('Messages SDK pairs the real task result with the tool invocation across turns', async (t) => {
  const sources = new TurnSources()
  const wire = messagesWire(t, 'read_task', { task: task.id }, '{{assignee:2}}')
  const answer = await run({
    target: { ...target, protocol: 'anthropic-messages' },
    prompt: '核对任务',
    system: systemPrompt('Asia/Shanghai', 'message', ['read_task'], ''),
    history: [
      { role: 'user', content: '之前是谁？' },
      { role: 'assistant', content: '旧姓名' },
    ],
    signal: new AbortController().signal,
    usage: meter(),
    authorize: async () => {},
    tools: [
      {
        name: 'read_task',
        label: '核对任务',
        description: '读取任务',
        parameters: { type: 'object', properties: { task: { type: 'integer' } }, required: ['task'] },
        execute: async (_, args) => {
          assert.equal(args.task, task.id)
          const row = sources.record(task, 'read_task')
          return { content: [{ type: 'text', text: JSON.stringify(row) }], details: null }
        },
      },
    ],
  })
  assert.equal(wire.length, 2)
  const result = wire[1].messages.at(-1).content[0]
  assert.equal(result.type, 'tool_result')
  assert.equal(result.tool_use_id, 'call_lookup')
  const row = JSON.parse(typeof result.content === 'string' ? result.content : result.content[0].text)
  assert.equal(row.num, 2)
  assert.equal(row.id, 71)
  assert.equal(row.assigneeName, task.assigneeName)
  assert.equal(row.assigneeRef, answer)
  assert.equal(sources.render(answer), task.assigneeName)
})
