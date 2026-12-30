import undici from 'undici'
import { randomBytes, randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { seal } from '../apps/api/src/pi/config.ts'

export const url = 'https://protocol.orbit.test'
export const target = {
  id: 1,
  revision: 1,
  connection: 1,
  protocol: 'openai-completions',
  upstream: 'orbit-test',
  name: 'orbit-test',
  baseUrl: url,
  apiKey: randomUUID(),
  stream: true,
  contextWindow: 64000,
  maxTokens: 8192,
}

// Intercept the provider boundary in this test process only. No model or
// dispatch switch for these scenarios is installed in the application.
export function intercept() {
  const original = undici.fetch
  process.env.PI_TRUSTED_HOSTS = new URL(url).host
  process.env.PI_MASTER_KEY = randomBytes(32).toString('base64')
  let step = () => ({ text: '你好' })
  const router = {
    respond(fn) {
      step = fn
    },
    reset() {
      undici.fetch = original
    },
  }
  undici.fetch = async (input, options) => {
    const req = new Request(input, options)
    if (req.url !== url + '/chat/completions') throw Error('Unexpected test transport')
    const { messages, tools, model } = await req.json()
    const call = (name, args = {}) => ({ name, args })
    const start = messages.findLastIndex(
      (m) =>
        m.role === 'user' &&
        !(Array.isArray(m.content) && m.content[0]?.text === 'Attached image(s) from tool result:'),
    )
    const content = messages[start].content
    const prompt = Array.isArray(content) ? content.map((c) => c.text).join('') : content
    const results = messages
      .slice(start + 1)
      .filter((m) => m.role === 'tool')
      .map((m) => m.content)
    const result = tools?.some((t) => t.function.name === 'read_sample')
      ? results.length
        ? { text: results.at(-1) }
        : call('read_sample')
      : await step({ messages, prompt, results, call, tools, signal: req.signal })
    const { name, args, text, finish } = result
    const chunks = name
      ? [
          {
            tool_calls: [
              {
                index: 0,
                id: 'call_' + randomUUID(),
                type: 'function',
                function: { name, arguments: JSON.stringify(args) },
              },
            ],
          },
        ]
      : text.match(/[\s\S]{1,64}/gu).map((content) => ({ content }))
    const id = randomUUID()
    const stream =
      [{ role: 'assistant' }, ...chunks, {}]
        .map(
          (delta, i) =>
            'data: ' +
            JSON.stringify({
              id,
              model,
              object: 'chat.completion.chunk',
              created: Math.floor(Date.now() / 1000),
              choices: [
                {
                  index: 0,
                  delta,
                  finish_reason:
                    i === chunks.length + 1 ? finish || (name ? 'tool_calls' : 'stop') : null,
                },
              ],
            }) +
            '\n\n',
        )
        .join('') + 'data: [DONE]\n\n'
    return new Response(stream, { headers: { 'content-type': 'text/event-stream' } })
  }
  return router
}

// Drive the real Messages SDK and retain its outgoing tool blocks for assertions.
export function messagesWire(t, tool, args, text) {
  const originalHost = process.env.PI_TRUSTED_HOSTS
  process.env.PI_TRUSTED_HOSTS = new URL(target.baseUrl).host
  t.after(() => {
    if (originalHost === undefined) delete process.env.PI_TRUSTED_HOSTS
    else process.env.PI_TRUSTED_HOSTS = originalHost
  })
  const wire = []
  // Model responses are synthetic. The SDK constructs both outgoing Messages requests.
  t.mock.method(undici, 'fetch', async (input, options) => {
    const req = new Request(input, options)
    const endpoint = new URL(req.url)
    assert.equal(endpoint.origin + endpoint.pathname, target.baseUrl + '/v1/messages')
    const payload = await req.json()
    wire.push(payload)
    const first = wire.length === 1
    const block = first
      ? { type: 'tool_use', id: 'call_lookup', name: tool, input: {} }
      : { type: 'text', text: '' }
    const delta = first
      ? { type: 'input_json_delta', partial_json: JSON.stringify(args) }
      : { type: 'text_delta', text }
    const events = [
      {
        type: 'message_start',
        message: {
          id: 'msg_' + wire.length,
          role: 'assistant',
          model: target.upstream,
          type: 'message',
          content: [],
          usage: { input_tokens: 1, output_tokens: 0 },
        },
      },
      { type: 'content_block_start', index: 0, content_block: block },
      { type: 'content_block_delta', index: 0, delta },
      { type: 'content_block_stop', index: 0 },
      {
        type: 'message_delta',
        delta: { stop_reason: first ? 'tool_use' : 'end_turn' },
        usage: { output_tokens: 1 },
      },
      { type: 'message_stop' },
    ]
    return new Response(
      events.map((e) => 'event: ' + e.type + '\ndata: ' + JSON.stringify(e) + '\n\n').join(''),
      { headers: { 'content-type': 'text/event-stream' } },
    )
  })
  return wire
}

export async function configure(db, project) {
  assert.ok(Number.isSafeInteger(project))
  const c = await db.query(
    "INSERT INTO ai_connections(name,chat,messages,enabled,project) VALUES('protocol.orbit.test',$1,'',true,$2) RETURNING id",
    [url, project],
  )
  const id = c.rows[0].id
  await db.query('UPDATE ai_connections SET secret=$1 WHERE id=$2', [
    seal(randomUUID(), id, project),
    id,
  ])
  const model = (
    await db.query(
      "INSERT INTO ai_models(name,upstream,protocol,connection,enabled,capabilities,project) VALUES('orbit-test','orbit-test','openai-completions',$1,true,$2,$3) RETURNING id",
      [id, { basic: true, stream: true, tools: true }, project],
    )
  ).rows[0].id
  await db.query("UPDATE ai_settings SET mode='live'")
  await db.query('UPDATE project_pi SET mode=\'live\',"defaultModel"=$1 WHERE project=$2', [
    model,
    project,
  ])
  return model
}

export function report({ call, results }) {
  if (!results.length) return call('load_skill', { name: 'progress' })
  const stats = results.slice(1).map((r) => JSON.parse(r))
  if (!stats.length || stats.at(-1).next != null)
    return call('project_stats', { offset: stats.at(-1)?.next || 0 })
  const summary = stats[0]
  const tasks = stats.flatMap((s) => s.items)
  return {
    text: [
      '# 项目进展报告',
      summary.from + ' 至 ' + summary.to,
      '期间完成 ' + summary.completed + ' 项，退回 ' + summary.returns + ' 次。',
      tasks.length
        ? tasks
            .map((t) => '- #' + t.num + ' ' + t.title + (t.reason ? '，退回原因 ' + t.reason : ''))
            .join('\n')
        : '暂无任务',
    ].join('\n\n'),
  }
}
export function revise({ messages }) {
  const previous = messages.findLast((m) => m.role === 'assistant').content
  return {
    text:
      previous.split('\n\n').slice(0, 3).join('\n\n') +
      '\n\n' +
      previous
        .split('\n')
        .filter((l) => l.includes('退回原因'))
        .join('\n') +
      '\n\n- 复核延期事项的截止日\n- 安排剩余任务验收',
  }
}
export function publish({ call, results, messages }) {
  const content = messages
    .slice(
      0,
      messages.findLastIndex((m) => m.role === 'user'),
    )
    .findLast((m) => m.role === 'assistant').content
  if (!results.length) return call('draft_document', { title: '项目进展报告', content })
  if (results.length === 1)
    return call('propose_tasks', {
      finish: true,
      items: content
        .split('\n')
        .slice(-2)
        .map((s) => ({ title: s.slice(2), acceptance: '补充核对记录' })),
    })
  return { text: '文档和任务建议已就绪。' }
}
export function selection({ call, results, prompt }) {
  const items = JSON.parse(prompt.split('\n')[1]).map((a, index) => ({
    title: a.text,
    index,
    acceptance: '交付后核对',
  }))
  return results.length ? { text: '已整理选区。' } : call('propose_tasks', { items, finish: true })
}
