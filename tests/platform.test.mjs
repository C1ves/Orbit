import undici from 'undici'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { fixture } from './fixture.mjs'
import { target } from '../apps/api/src/pi/config.ts'
import { provider, restrictedFetch } from '../apps/api/src/pi/provider.ts'
import { bootstrapAdmin } from '../apps/api/src/bootstrapAdmin.ts'
import { hashPassword } from '../apps/api/src/password.ts'
import { login } from './pi-session.mjs'

test('fresh installs permit Pi globally, projects opt in and operator choices survive a restart', async (t) => {
  delete process.env.PI_MODE
  delete process.env.PI_FORCE_OFF
  const f = await fixture()
  t.after(() => f.cleanup())
  const credentials = { name: 'operator', password: randomUUID() }
  const admin = await login(f, credentials, 'register')
  const uid = (await admin('/me')).user.id
  await f.db.query('UPDATE users SET admin=true WHERE id=$1', [uid])
  assert.equal((await admin('/admin')).mode, 'live')
  const { id } = await admin('/projects', { name: '新建项目' })
  const project = '/projects/' + id + '/assistant'
  assert.equal((await admin(project + '/manage')).settings.mode, 'off')
  assert.equal((await admin(project)).models.length, 0)
  await admin('/admin/settings', { mode: 'off' })
  process.env.PI_MODE = 'live'
  await f.restart()
  const second = await login(f, credentials)
  assert.equal((await second('/admin')).mode, 'off')
  process.env.PI_FORCE_OFF = '1'
  await second('/admin/settings', { mode: 'live' }, 403)
  delete process.env.PI_FORCE_OFF
})

test('platform and skills', async (t) => {
  process.env.PI_MODE = 'off'
  delete process.env.PI_MASTER_KEY
  delete process.env.PI_FORCE_OFF
  process.env.PI_TRUSTED_HOSTS = 'api.deepseek.com,example.org'
  const initialPassword = randomUUID()
  process.env.ORBIT_ADMIN_PASSWORD_HASH = await hashPassword(initialPassword)
  const f = await fixture()
  t.after(() => f.cleanup())
  function session() {
    let cookie
    return async (path, payload, status = 200) => {
      const r = await f.inject({
        url: '/api/' + path,
        method: payload ? 'POST' : 'GET',
        payload,
        headers: { origin: f.address, 'x-orbit': '1', cookie: cookie || '' },
      })
      if (r.headers['set-cookie']) cookie = r.headers['set-cookie'].split(';')[0]
      assert.equal(r.statusCode, status, path)
      return r.body
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line))
        .at(-1)
    }
  }
  const admin = session(),
    member = session()
  await t.test(
    'startup creates an independent admin, keeps credentials and honors revocation',
    async () => {
      const root = session()
      const credentials = { name: 'admin', password: initialPassword }
      await root('auth/login', credentials)
      assert.equal((await root('me')).admin, true)
      await root('admin')
      await root('auth/logout', {})
      await root('auth/register', { ...credentials, name: 'Admin' }, 409)
      const replacement = randomUUID()
      await f.db.query("UPDATE users SET password=$1,admin=false WHERE name='admin'", [
        await hashPassword(replacement),
      ])
      await bootstrapAdmin(f.db)
      await root('auth/login', { name: 'admin', password: replacement })
      await root('admin', null, 403)
      await root('auth/logout', {})
      assert.equal((await f.db.query("SELECT id FROM users WHERE lower(name)='admin'")).rowCount, 1)
    },
  )
  await t.test(
    'a malformed bootstrap hash is refused and concurrent starts only create one account',
    async () => {
      await f.db.query("DELETE FROM users WHERE name='admin'")
      await assert.rejects(bootstrapAdmin(f.db, 'invalid'), /Argon2id/)
      await assert.rejects(bootstrapAdmin(f.db, '$argon2id$invalid'), /格式无效/)
      await Promise.all([bootstrapAdmin(f.db), bootstrapAdmin(f.db)])
      const rows = await f.db.query("SELECT id,admin FROM users WHERE name='admin'")
      assert.equal(rows.rowCount, 1)
      assert.equal(rows.rows[0].admin, true)
      const actions = await f.db.query('SELECT id FROM platform_audit WHERE action=$1', [
        '初始化平台管理员 #' + rows.rows[0].id,
      ])
      assert.equal(actions.rowCount, 1)
    },
  )
  await admin('auth/login', { name: 'admin', password: initialPassword })
  await member('auth/register', { name: 'creator', password: randomUUID() })
  const uid = (await member('me')).user.id
  const { id } = await member('projects', { name: '隔离项目' })
  const base = 'projects/' + id + '/assistant'
  const manage = (path = '', payload, status) =>
    member(base + '/manage' + (path ? '/' + path : ''), payload, status)
  await t.test('role separation, retired global model endpoints and default off mode', async () => {
    await member('admin', null, 403)
    await member('admin/settings', { mode: 'live' }, 403)
    await admin('admin/model', {}, 404)
    await admin('admin/test', {}, 404)
    await admin('admin/rotate', {}, 404)
    await admin('admin/settings', { selectable: true }, 400)
    await admin(base, null, 404)
    await admin(base + '/manage', null, 404)
    await admin('projects/' + id + '/board', null, 404)
    assert.equal((await member(base)).reason, '本项目尚未启用 Pi')
    await member(base + '/chat', {}, 503)
    await member('projects/' + id + '/tasks', { key: randomUUID(), title: '离线任务' })
    assert.deepEqual((await manage()).models, [])
    assert.equal((await admin('admin')).models, undefined)
  })
  const secret = randomUUID()
  const first = {
    upstream: 'flash',
    protocol: 'openai-completions',
    url: 'https://api.deepseek.com',
    secret,
  }
  let a, b, c, conn
  const caps = { basic: true, stream: true, tools: true }
  const get = (model, test = false) => target(f.db, id, model, test)
  const verify = () => f.db.query('UPDATE ai_models SET capabilities=$1 WHERE project=$2', [caps, id])
  await t.test('atomic project form, trust policy, encrypted key, two adapters', async () => {
    await manage('model', first, 503)
    process.env.PI_MASTER_KEY = randomBytes(32).toString('base64')
    await manage('model', { ...first, url: 'http://example.org' }, 400)
    await manage('model', { ...first, url: 'https://invalid.example' }, 400)
    assert.equal((await manage()).connections.length, 0)
    a = (await manage('model', first)).id
    const d = await manage()
    assert.deepEqual(d.availableModels, [])
    assert.ok(!JSON.stringify(d).includes(secret))
    conn = d.models[0].connection
    b = (await manage('model', { ...first, secret: undefined, reuse: conn, upstream: 'other' })).id
    c = (
      await manage('model', {
        ...first,
        protocol: 'anthropic-messages',
        url: 'https://api.deepseek.com/anthropic',
      })
    ).id
    const x = await get(a, true),
      y = await get(b, true),
      z = await get(c, true)
    assert.ok(x.apiKey === secret && y.apiKey === secret)
    assert.notEqual(provider(x).model.provider, provider(z).model.provider)
    assert.equal(provider(z).model.api, 'anthropic-messages')
    assert.throws(() => restrictedFetch(x)('https://example.org'), /未经授权/)
    await manage('test', { model: a, revision: 1 }, 503)
    await manage(
      'model',
      { ...first, secret: undefined, id: b, revision: 1, url: 'https://example.org' },
      400,
    )
    assert.equal((await get(b, true)).connection, conn)
    await manage('model', { ...first, secret: undefined, id: b, revision: 1 }, 409)
    assert.equal((await get(b, true)).upstream, 'other')
    await manage('model', { ...first, id: b, revision: 12 }, 409)
    assert.equal((await manage()).connections.length, 2)
    await admin('admin/settings', { mode: 'live' })
    await manage('settings', { mode: 'live' }, 409)
    await manage('test', { model: a, revision: 99 }, 409)
    assert.equal((await f.db.query('SELECT id FROM ai_calls')).rowCount, 0)
  })
  await t.test('partial preferences, default protection, key rotation and detach', async () => {
    await manage('settings', { defaultModel: a }, 400)
    await verify()
    await manage('settings', { defaultModel: a })
    await manage('settings', { mode: 'mock' }, 400)
    await manage('settings', { mode: 'live' })
    assert.deepEqual(
      (await member(base)).models.map((m) => m.id),
      [a],
    )
    await Promise.all([
      manage('settings', { selectable: true }),
      manage('settings', { skill: { name: 'progress', enabled: false } }),
    ])
    const d = await member(base)
    assert.equal(d.models.length, 3)
    assert.deepEqual(
      (await manage()).availableModels,
      d.models.map((m) => m.id),
    )
    assert.ok(!d.skills.includes('progress'))
    await manage('enable', { id: a, enabled: false, revision: 1 }, 409)
    await manage('settings', { defaultModel: c })
    await manage('settings', { defaultModel: b, expectedDefaultModel: a }, 409)
    assert.equal((await manage()).settings.defaultModel, c)
    await manage('enable', { id: a, enabled: false, revision: 1 })
    await manage('enable', { id: a, enabled: true, revision: 2 })
    const next = randomUUID()
    await manage('rotate', { models: [a], revisions: [3], connection: conn, secret: next }, 409)
    await manage('rotate', { models: [a, b], revisions: [1, 1], connection: conn, secret: next }, 409)
    await manage('rotate', { models: [a, b], revisions: [3, 1], connection: conn, secret: next })
    assert.ok((await get(b, true)).apiKey === next)
    assert.deepEqual(
      (await member(base)).models.map((m) => m.id),
      [c],
    )
    await verify()
    const privateKey = randomUUID()
    const current = (await manage()).models.find((m) => m.id === a)
    await manage('model', { ...first, id: a, revision: current.revision, secret: privateKey })
    assert.ok((await get(a, true)).apiKey === privateKey && (await get(b)).apiKey === next)
    assert.deepEqual(
      (await member(base)).models.map((m) => m.id),
      [b, c],
    )
    process.env.PI_FORCE_OFF = '1'
    await manage('test', { model: c, revision: 1 }, 503)
    assert.equal((await member(base)).mode, 'off')
    delete process.env.PI_FORCE_OFF
  })
  await t.test(
    'plain models, receiver isolation, opt-in context, no remote call on selection',
    async () => {
      await f.db.query('UPDATE ai_models SET capabilities=$1', [
        { basic: true, stream: false, tools: false },
      ])
      const requests = []
      const original = undici.fetch
      undici.fetch = async (url, init) => {
        requests.push({ url, body: JSON.parse(init.body) })
        return Response.json({
          choices: [{ message: { content: '普通回复' } }],
          content: [{ type: 'text', text: '普通回复' }],
        })
      }
      try {
        const models = (await member(base)).models
        assert.equal(requests.length, 0)
        const send = (model, text, thread, history = []) =>
          member(base + '/chat', {
            text,
            thread,
            history,
            scope: 'message',
            model,
            acceptedReceiver: model + ':' + models.find((m) => m.id === model).revision,
            receiver: model + ':' + models.find((m) => m.id === model).revision,
          })
        const first = (await send(a, '仅第一家可见')).done
        const r = await f.db.query('SELECT thread FROM chat_messages WHERE id=$1', [first.id])
        const thread = r.rows[0].thread
        const second = (await send(c, '第二轮', thread)).done
        assert.equal(second.body, '普通回复')
        assert.ok(!JSON.stringify(requests[1]).includes('仅第一家可见'))
        assert.ok(requests[1].url.endsWith('/anthropic/v1/messages'))
        await send(c, '第三轮', thread, [first.id - 1])
        assert.ok(JSON.stringify(requests[2]).includes('仅第一家可见'))
        assert.deepEqual(
          requests[2].body.messages.map((m) => m.role),
          ['user', 'user', 'assistant', 'user'],
        )
        assert.doesNotMatch(requests[2].body.system, /project_stats|load_skill|draft_document|进度报告/)
        assert.equal(requests[2].body.messages.at(-1).content, '第三轮')
        await member(
          base + '/chat',
          { model: c, receiver: 'stale', text: 'hello', scope: 'message' },
          409,
        )
        assert.equal(requests.length, 3)
      } finally {
        undici.fetch = original
      }
    },
  )
  await t.test(
    'server-side full period, split by type, nullable tokens, paging and authorization',
    async () => {
      await f.db.query(
        "INSERT INTO ai_calls(project,uid,model,mode,skill,created,result,duration,tokens) SELECT $3,$1,$2,'live',CASE WHEN i%3=0 THEN 'test' ELSE 'chat' END,now()-i*interval '1 hour',CASE WHEN i%5=0 THEN '执行中' WHEN i%3=0 THEN '失败' ELSE '成功' END,100,CASE WHEN i%3=0 THEN 15 END FROM generate_series(1,180)i",
        [uid, b, id],
      )
      const q = '?period=7d&model=' + b
      const m = await manage('overview' + q)
      assert.equal(m.count, 167)
      assert.equal(m.finished, 134)
      assert.equal(m.success, 90)
      assert.equal(m.tokens, 825)
      assert.equal(
        m.trend.reduce((n, x) => n + x.count, 0),
        167,
      )
      assert.ok([7, 8].includes(m.trend.length))
      for (const key of ['tokens', 'searches', 'errors'])
        assert.equal(
          m.trend.reduce((n, x) => n + (x[key] ?? 0), 0),
          m[key],
        )
      const hourly = await manage('overview?period=24h&model=' + b)
      assert.ok([24, 25].includes(hourly.trend.length))
      for (let i = 1; i < hourly.trend.length; i++)
        assert.equal(hourly.trend[i].from, hourly.trend[i - 1].to)
      for (const { from, to, count } of m.trend) {
        const params = new URLSearchParams({ period: 'custom', model: b, from, to })
        assert.equal((await manage('calls?' + params)).total, count)
      }
      const rows = await manage('calls' + q + '&page=4')
      assert.equal(rows.rows.length, 20)
      assert.equal(rows.total, 167)
      assert.equal((await manage('calls' + q + '&result=error')).total, 44)
      assert.equal((await manage('overview' + q + '&type=test')).count, 55)
      assert.equal((await manage('overview' + q + '&type=live')).count, 112)
      assert.equal((await manage('overview?model=' + a)).tokens, null)
      assert.equal((await manage('overview?model=' + b)).count, 23)
      assert.ok(rows.rows.every((r) => !('uid' in r)))
      const stats = await admin('admin/overview?period=7d')
      assert.equal(stats.failures, undefined)
      const totals = await admin('admin/calls?period=7d')
      assert.equal(totals.rows.length, 1)
      assert.equal(totals.rows[0].project, id)
      assert.equal(totals.rows[0].count, stats.count)
      assert.ok(!JSON.stringify(totals).includes('仅第一家可见'))
      await member('admin/calls', null, 403)
      await member('admin/audit', null, 403)
      assert.ok(!JSON.stringify(await admin('admin/audit')).includes(secret))
    },
  )
  await t.test(
    'Shanghai midnight, partial days, exclusive adjacent edges and exact failures',
    async () => {
      const from = '2024-01-01T15:50:00.000Z'
      const to = '2024-01-01T16:20:00.000Z'
      await f.db.query(
        `INSERT INTO ai_calls(project,uid,model,mode,skill,created,result)
       SELECT $3,$1,$2,'live','chat',timestamptz '2024-01-01T16:00:00Z' + us * interval '1 microsecond','超时'
         FROM unnest(ARRAY[-600000001,-600000000,-1,0,1199999999,1200000000]) us`,
        [uid, b, id],
      )
      await f.db.query(
        `INSERT INTO ai_calls(project,uid,model,mode,skill,created,result)
       VALUES($5,$1,$2,'live','test',$4,'成功'),($5,$1,$3,'live','chat',$4,'成功')`,
        [uid, b, a, from, id],
      )
      const query = { period: 'custom', model: b, type: 'live', from, to }
      const overview = await manage('overview?' + new URLSearchParams(query))
      assert.equal(overview.count, 4)
      const [left, right] = overview.trend
      assert.equal(Date.parse(left.from), Date.parse(from))
      assert.equal(Date.parse(right.to), Date.parse(to))
      assert.equal(Date.parse(left.to), Date.parse('2024-01-02T00:00:00+08:00'))
      assert.equal(left.to, right.from)
      const seen = new Set()
      for (const bucket of [left, right]) {
        const q = new URLSearchParams({ ...query, from: bucket.from, to: bucket.to })
        const { total, rows } = await manage('calls?' + q)
        assert.equal(total, 2)
        assert.equal(bucket.count, total)
        assert.equal(bucket.errors, total)
        for (const row of rows) seen.add(row.id)
      }
      assert.equal(seen.size, 4)
      const singleInstant = new URLSearchParams({
        ...query,
        from: '2024-01-02T00:00:00.000000+08:00',
        to: '2024-01-02T00:00:00.000001+08:00',
      })
      assert.equal((await manage('calls?' + singleInstant)).total, 1)
      const call = overview.failures[2].id
      const exact = await manage('calls?' + new URLSearchParams({ ...query, call, result: 'error' }))
      assert.deepEqual(
        exact.rows.map((row) => row.id),
        [call],
      )
      const invalid = new URLSearchParams({ ...query, to: from })
      await manage('overview?' + invalid, null, 400)
    },
  )
})
