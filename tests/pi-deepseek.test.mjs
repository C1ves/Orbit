import undici from 'undici'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { fixture } from './fixture.mjs'
import { login } from './pi-session.mjs'
import { configure, intercept } from './upstream.mjs'
import { publicQuery } from '../apps/api/src/pi/webSearch.ts'

import { host, privateMarker, resultURL, sample, completions, messages } from './deepseek-wire.mjs'
const projectName = '内部策划' + randomUUID().slice(0, 5)

function wire(t) {
  const records = [],
    searches = [],
    errors = []
  let plan = [],
    respond = () => Response.json(sample)
  t.mock.method(undici, 'fetch', async (input, options) => {
    const req = new Request(input, options)
    const url = new URL(req.url),
      body = await req.json()
    if (url.origin !== host || options.redirect !== 'error' || !options.dispatcher)
      errors.push('未使用限定传输')
    if (url.pathname === '/v1/tools/search') {
      searches.push(body)
      if (!req.headers.has('authorization')) errors.push('缺少搜索凭据')
      return respond(req.signal)
    }
    const chat = url.pathname === '/chat/completions'
    if (!chat && url.pathname !== '/anthropic/v1/messages') errors.push('协议路径错误')
    records.push(body)
    const step = plan.shift()
    if (!step) {
      errors.push('计划外模型调用')
      return new Response(null, { status: 400 })
    }
    if (!body.stream) {
      const out = { type: 'text', text: step.text }
      return Response.json(
        chat
          ? {
              choices: [
                {
                  message: { content: step.text, reasoning_content: privateMarker },
                  finish_reason: step.length ? 'length' : 'stop',
                },
              ],
            }
          : {
              content: [{ type: 'thinking', thinking: privateMarker, signature: '' }, out],
              stop_reason: step.length ? 'max_tokens' : 'end_turn',
            },
      )
    }
    const result = { thinking: body.thinking?.type === 'enabled', id: 'call_' + records.length, ...step }
    return chat ? completions(body.model, result) : messages(body.model, result)
  })
  return {
    records,
    searches,
    errors,
    next(steps, search = () => Response.json(sample)) {
      records.length = 0
      searches.length = 0
      plan = steps.slice()
      respond = search
    },
  }
}

test('Only public terms from this turn may leave through the dedicated search endpoint', () => {
  const area = '项目甲'
  assert.equal(
    publicQuery('联网查 Node.js 最新版本', area, 'Node.js latest version'),
    'node.js latest version',
  )
  assert.equal(publicQuery('请核实，公开关键词：Vue 最新版', area, 'Vue latest'), 'vue latest')
  for (const [q, keywords] of [
    ['整理本项目的待办', 'Node.js'],
    ['查询 Elasticsearch 版本', '保密信息'],
    ['查询今日新闻', '查询今日新闻'],
    ['联网查询项目甲', area],
    ['请问附件信息', '附件'],
    ['资料中有密码和手机号', '手机号'],
    ['联网查询 192.168.3.2', '192.168.3.2'],
    ['联网查询账号 someone@example.test', 'someone'],
    ['查询 node.js', 'node.js ' + privateMarker],
    ['查询官网', '官网'],
    ['不要联网查 Node.js 最新版本', 'Node.js latest version'],
  ])
    assert.equal(publicQuery(q, area, keywords), undefined)
})

test('DeepSeek official protocol requests, ephemeral continuation and scoped search', async (t) => {
  const stub = intercept()
  t.after(stub.reset)
  const f = await fixture()
  t.after(() => f.cleanup())
  const a = await login(f, { name: 'tester_a', password: randomUUID() }, 'register')
  const b = await login(f, { name: 'tester_b', password: randomUUID() }, 'register')
  process.env.PI_TRUSTED_HOSTS = 'api.deepseek.com,protocol.orbit.test'
  const spy = wire(t)
  const search = { name: 'web_search', args: { query: 'Node.js latest version' } }
  const question = '请联网查 Node.js 最新版本并附来源'
  for (const protocol of ['openai-completions', 'anthropic-messages']) {
    const chat = protocol === 'openai-completions'
    const { id } = await a('/projects', { name: projectName })
    const base = '/projects/' + id + '/assistant'
    const model = await configure(f.db, id)
    await f.db.query('UPDATE ai_connections SET chat=$1,messages=$2 WHERE project=$3', [
      host,
      host + '/anthropic',
      id,
    ])
    await f.db.query('UPDATE ai_models SET protocol=$1,upstream=$2 WHERE project=$3', [
      protocol,
      'deepseek-flash',
      id,
    ])
    const receiver = model + ':1'
    const params = { model, scope: 'project', receiver, acceptedReceiver: receiver }
    const ask = async (text, extra = {}) => {
      const events = await a(base + '/chat', { ...params, text, ...extra })
      assert.ok(!JSON.stringify(events).includes(privateMarker))
      const answer = events.at(-1).done
      assert.ok(answer && !answer.data.error, answer?.data.error || '未保存答复')
      return { events, answer, thread: events[0].thread }
    }
    function checkOptions(body, enabled) {
      assert.equal(body.thinking?.type, enabled ? 'enabled' : 'disabled')
      assert.equal(body.reasoning_effort, chat && enabled ? 'high' : undefined)
      assert.equal(body.output_config?.effort, !chat && enabled ? 'high' : undefined)
      assert.ok(!JSON.stringify(body.tools ?? []).includes('deepseek_web_search'))
    }
    function verifyPrivate(turn) {
      if (chat) {
        assert.ok(turn.reasoning_content === privateMarker)
        assert.ok(!JSON.stringify(turn.content).includes(privateMarker))
      } else {
        assert.ok(turn.content.some((c) => c.type === 'thinking' && c.thinking === privateMarker))
        assert.ok(!turn.content.some((c) => c.type === 'text' && c.text.includes(privateMarker)))
      }
    }
    await t.test(
      protocol + ' two consecutive tools, typed thinking blocks, sources and follow-up',
      async () => {
        const cfg = (await a(base)).models[0]
        assert.deepEqual(cfg.features, { thinking: true, webSearch: true })
        spy.next([search, { name: 'project_stats', args: {} }, { text: '已核对 [1]' }])
        const { events, answer, thread } = await ask(question)
        assert.ok(events.some((e) => e.progress === '思考中'))
        assert.ok(events.some((e) => e.progress === '正在搜索网页'))
        assert.equal(spy.records.length, 3)
        for (const body of spy.records) checkOptions(body, true)
        const sent = spy.records[2].messages
        const calls = sent.filter((m) => m.role === 'assistant')
        assert.equal(calls.length, 2)
        for (const turn of calls) {
          verifyPrivate(turn)
          const result = sent[sent.indexOf(turn) + 1]
          if (chat) assert.equal(result.tool_call_id, turn.tool_calls[0].id)
          else {
            assert.equal(result.role, 'user')
            assert.equal(
              result.content[0].tool_use_id,
              turn.content.find((c) => c.type === 'tool_use').id,
            )
          }
        }
        assert.deepEqual(spy.searches, [{ query: 'node.js latest version', count: 5 }])
        assert.equal(answer.data.web.status, 'success')
        assert.deepEqual(answer.data.web.sources, [
          {
            title: 'Node 发布记录',
            site: 'nodejs.org',
            url: resultURL,
            date: '2025-05-20T04:00:00.000Z',
          },
        ])
        assert.equal(answer.body, '已核对 [1]')
        assert.equal((await a(base + '/manage/overview')).searches, 1)
        spy.next([{ text: '继续核对' }])
        await ask('上次的结果呢', { thread })
        verifyPrivate(spy.records[0].messages.find((m) => m.role === 'assistant'))
        const persisted = await a(base + '/threads/' + thread)
        assert.ok(!JSON.stringify(persisted).includes(privateMarker))
        const raw = await f.db.query('SELECT body,data FROM chat_messages WHERE thread=$1', [thread])
        assert.ok(!JSON.stringify(raw.rows).includes(privateMarker))
        assert.ok(!JSON.stringify(await a(base + '/manage/calls')).includes(privateMarker))
        spy.next([
          search,
          search,
          {
            text: '已核对 [1]，不应采信 [9] 或 [虚构](https://invalid.example/) 或 https://invalid.example/fake',
          },
        ])
        const sanitized = await ask(question)
        assert.equal(spy.searches.length, 1, 'repeated query is not billed twice')
        assert.doesNotMatch(sanitized.answer.body, /invalid\.example|\[9\]/)
        spy.next([{ text: '继续核对' }])
        await ask('继续', { thread: sanitized.thread })
        assert.ok(!JSON.stringify(spy.records).includes(privateMarker))
        assert.ok(!JSON.stringify(spy.records).includes('invalid.example'))
      },
    )
    await t.test(
      protocol + ' internal task, disabled search, refusal, blank and unavailable results',
      async () => {
        spy.next([{ name: 'project_stats', args: {} }, { text: '本项目暂无待办' }])
        const task = await ask('汇总本项目未完成任务')
        assert.equal(task.answer.data.web.status, 'unused')
        assert.equal(spy.searches.length, 0)
        spy.next([{ text: '已联网核实' }])
        const off = await ask(question, { thinking: false, webSearch: false })
        assert.equal(off.answer.data.web.status, 'disabled')
        assert.doesNotMatch(off.answer.body, /已联网核实/)
        assert.ok(!off.events.some((e) => e.text?.includes('已联网核实')))
        assert.equal(spy.searches.length, 0)
        checkOptions(spy.records[0], false)
        assert.ok(!JSON.stringify(spy.records[0].tools).includes('"name":"web_search"'))
        spy.next([{ text: '仅依据已有信息整理' }])
        const privateOnly = await ask('不要联网，按手头的信息整理')
        assert.equal(privateOnly.answer.data.web.status, 'disabled')
        assert.ok(!JSON.stringify(spy.records[0].tools).includes('"name":"web_search"'))
        spy.next([{ ...search, args: { query: '敏感附件中的文字' } }, { text: '已联网核实' }])
        const blocked = await ask(question)
        assert.equal(blocked.answer.data.web.status, 'blocked')
        assert.ok(!blocked.events.some((e) => e.progress === '正在搜索网页'))
        assert.equal(spy.searches.length, 0)
        for (const [expectedStatus, response] of [
          ['empty', () => Response.json({ results: [] })],
          ['failed', () => new Response(null, { status: 401 })],
          [
            'timeout',
            () => {
              throw new DOMException('', 'TimeoutError')
            },
          ],
        ]) {
          spy.next([search, { text: '已联网核实' }], response)
          const { answer } = await ask(question)
          assert.equal(answer.data.web.status, expectedStatus)
          assert.equal(spy.searches.length, 1)
          assert.doesNotMatch(answer.body, /已联网核实/)
        }
        spy.next([])
        await b(base + '/chat', { ...params, text: question }, 404)
        assert.equal(spy.searches.length + spy.records.length, 0)
      },
    )
    await t.test(
      protocol + ' project shutdown aborts an in-flight Search request without a follow-up',
      async () => {
        const started = Promise.withResolvers(),
          stopped = Promise.withResolvers()
        spy.next([search], async (signal) => {
          started.resolve()
          if (!signal.aborted)
            await new Promise((resolve) => signal.addEventListener('abort', resolve, { once: true }))
          stopped.resolve()
          throw new DOMException('', 'AbortError')
        })
        const pending = a(base + '/chat', { ...params, text: question })
        const timeout = AbortSignal.timeout(5000)
        const expired = new Promise((_, reject) =>
          timeout.addEventListener('abort', () => reject(Error('取消未及时到达搜索服务')), {
            once: true,
          }),
        )
        await Promise.race([started.promise, expired])
        await a(base + '/manage/settings', { mode: 'off' })
        await Promise.race([stopped.promise, expired])
        const events = await pending
        assert.ok(events.some((e) => e.progress === '正在搜索网页'))
        assert.match(events.at(-1).error, /重新核对|已停止/)
        assert.equal(spy.records.length, 1)
        assert.equal(spy.searches.length, 1)
        assert.equal((await a(base + '/threads/' + events[0].thread)).items.length, 1)
        await a(base + '/manage/settings', { mode: 'live' })
      },
    )
    await t.test(
      protocol + ' legacy null defaults upgrade to on; explicit choices survive display edits',
      async () => {
        const prior = (await a(base + '/manage')).models[0]
        const form = {
          id: model,
          revision: prior.revision,
          protocol,
          url: chat ? host : host + '/anthropic',
          upstream: prior.upstream,
        }
        const saved = await a(base + '/manage/model', {
          ...form,
          name: '对照一',
          thinking: false,
          webSearch: false,
        })
        await a(base + '/manage/model', { ...form, revision: saved.revision, name: '对照二' })
        const checked = (await a(base)).models[0]
        assert.deepEqual(checked.features, { thinking: false, webSearch: false })
        assert.equal(checked.revision, prior.receiverRevision)
        spy.next([{ text: '不启动检索' }])
        await ask(question)
        checkOptions(spy.records[0], false)
        assert.equal(spy.searches.length, 0)
        const current = (await a(base + '/manage')).models[0]
        await a(base + '/manage/model', {
          ...form,
          revision: current.revision,
          thinking: true,
          webSearch: true,
        })
      },
    )
    await t.test(
      protocol + ' ordinary response, length continuation, high and explicit off',
      async () => {
        await f.db.query('UPDATE ai_models SET capabilities=$1 WHERE id=$2', [
          { basic: true, stream: false, tools: false },
          model,
        ])
        spy.next([{ text: '前段', length: true }, { text: '后段' }])
        const { answer } = await ask('续写一段', { scope: 'message' })
        assert.equal(answer.body, '前段后段')
        assert.equal(answer.data.web.status, 'unavailable')
        for (const body of spy.records) checkOptions(body, true)
        verifyPrivate(spy.records[1].messages.find((m) => m.role === 'assistant'))
        spy.next([{ text: '没有联网' }])
        await ask('请回答', { scope: 'message', thinking: false, webSearch: false })
        checkOptions(spy.records[0], false)
      },
    )
  }
  assert.deepEqual(spy.errors, [])
})
