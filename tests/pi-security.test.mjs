import undici from 'undici'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import dns from 'node:dns'
import { randomUUID } from 'node:crypto'
import { fixture } from './fixture.mjs'
import { login } from './pi-session.mjs'
import { configure, intercept, url, target as mockTarget } from './upstream.mjs'
import { baseURL, modelLookup, modelTransport, trustedHosts } from '../apps/api/src/pi/network.ts'
import { restrictedFetch } from '../apps/api/src/pi/provider.ts'

test('only approved public HTTPS recipients can receive Pi requests, including the socket lookup', async (t) => {
  const host = new URL(url).hostname
  const previous = process.env.PI_TRUSTED_HOSTS
  t.after(() => {
    if (previous === undefined) delete process.env.PI_TRUSTED_HOSTS
    else process.env.PI_TRUSTED_HOSTS = previous
  })
  process.env.PI_TRUSTED_HOSTS = [
    host,
    'localhost',
    '127.0.0.1',
    '192.168.9.1',
    '[::1]',
    '[::ffff:7f00:1]',
    'dev.internal',
    'stage.lan',
  ].join(',')
  assert.deepEqual(trustedHosts(), [host])
  assert.equal(baseURL(url + '/v1/'), url + '/v1')
  for (const v of [
    'http://' + host,
    'https://127.0.0.1',
    'https://[::1]',
    'https://192.168.9.1',
    'https://dev.internal',
    'https://me@' + host,
    url + '@wrong.test',
    url + '?extra=1',
    url + '/chat/completions',
    url + '/v1/messages',
    url + '.other.test',
  ])
    assert.throws(() => baseURL(v))
  assert.throws(() => baseURL(url, []))
  let answers = []
  t.mock.method(dns, 'lookup', (hostname, options, done) => {
    assert.equal(hostname, host)
    assert.equal(options.all, true)
    done(
      null,
      answers.map((address) => ({ address, family: address.includes(':') ? 6 : 4 })),
    )
  })
  const lookup = () =>
    new Promise((resolve, reject) =>
      modelLookup(host, { all: true }, (e, result) => (e ? reject(e) : resolve(result))),
    )
  answers = ['1.1.1.1', '2606:4700:4700::1111']
  assert.equal((await lookup()).length, 2)
  for (const hidden of [
    '127.0.0.1',
    '192.168.0.1',
    '169.254.169.254',
    '::1',
    '::ffff:10.0.0.2',
    'fc00::12',
    'ff0e::1',
    '0.0.0.0',
  ]) {
    answers = ['1.1.1.1', hidden]
    await assert.rejects(lookup(), /公网范围/)
  }
  const fetch = t.mock.method(undici, 'fetch', async () => {
    throw Error('simulated blocked redirect')
  })
  const request = restrictedFetch(mockTarget)
  assert.throws(() => request(url + '/other'))
  assert.throws(() => request('https://untrusted.test/chat/completions'))
  await assert.rejects(
    request(url + '/chat/completions', { method: 'POST', body: '{}' }),
    /无法连接模型服务/,
  )
  assert.equal(fetch.mock.callCount(), 1)
  const [, options] = fetch.mock.calls[0].arguments
  assert.equal(options.redirect, 'error')
  assert.equal(options.dispatcher, modelTransport)
})

async function setup(t) {
  const stub = intercept()
  t.after(stub.reset)
  const f = await fixture()
  t.after(() => f.cleanup())
  const read = async (sql, ...args) => (await f.db.query(sql, args)).rows
  const [owner, manager, member, platform] = await Promise.all(
    ['owner_a', 'lead_b', 'peer_c', 'platform'].map(async (name) => {
      const credentials = { name, password: randomUUID() }
      const api = await login(f, credentials, 'register')
      return Object.assign(api, { id: (await api('/me')).user.id, credentials })
    }),
  )
  await read('UPDATE users SET admin=true WHERE id=$1', platform.id)
  const p = (await owner('/projects', { name: '筹备讨论' })).id
  const other = (await owner('/projects', { name: '管理资料' })).id
  const P = '/projects/' + p,
    Q = '/projects/' + other
  for (const project of [P, Q]) {
    const invite = await owner(project + '/invites', {})
    for (const user of [member, manager]) await user('/projects/join', { code: invite.code })
  }
  const role = (role, version) =>
    owner(P + '/members/' + manager.id + '/role', { role, version }, 200, 'PATCH')
  await role('admin', 1)
  const model = await configure(f.db, p)
  const chat = P + '/assistant',
    M = chat + '/manage',
    otherChat = Q + '/assistant'
  const receiver = model + ':1'
  const ask = { model, text: '请简短回答', scope: 'message', receiver, acceptedReceiver: receiver }
  return {
    f,
    read,
    stub,
    owner,
    manager,
    member,
    platform,
    role,
    p,
    P,
    Q,
    other,
    model,
    chat,
    M,
    otherChat,
    ask,
  }
}

test('isolated project configuration, privacy, consent, credential lifecycle and audit', async (t) => {
  const { f, read, stub, owner, manager, member, platform, p, other, model, chat, M, otherChat, ask } =
    await setup(t)
  const initial = await manager(M)
  const connection = initial.models[0].connection
  const secret = randomUUID()
  const form = { id: model, revision: 1, upstream: 'orbit-test', protocol: 'openai-completions', url }
  const raw = await read('SELECT secret FROM ai_connections WHERE id=$1', connection)
  const marker = '仅当前接收方可见的临时草稿'
  const out = []
  stub.respond(({ messages }) => {
    out.push(JSON.stringify(messages))
    return { text: '已处理。' }
  })
  let thread, oldMessage
  await t.test(
    'new project is off, neither role nor credentials propagate across projects',
    async () => {
      const catalog = await manager(otherChat)
      assert.equal(catalog.manage, false)
      assert.deepEqual(catalog.models, [])
      assert.equal(catalog.reason, '本项目尚未启用 Pi')
      assert.equal((await owner(otherChat + '/manage')).connections.length, 0)
      await manager(otherChat + '/manage/model', { ...form, secret }, 403)
      await owner(otherChat + '/manage/model', { ...form, id: undefined, reuse: connection }, 404)
      await manager(otherChat + '/chat', ask, 503)
      for (const path of [M, M + '/calls', M + '/overview']) {
        await member(path, null, 403)
        await platform(path, null, 404)
      }
      assert.equal((await manager(chat)).manage, true)
      assert.equal((await member(chat)).manage, false)
      assert.ok(!JSON.stringify(initial).includes(raw[0].secret))
      assert.ok(!JSON.stringify(await member(chat)).includes('connection'))
      assert.equal(out.length, 0)
    },
  )
  await t.test(
    'first submission and scope expansion require matching confirmation, display names do not',
    async () => {
      await member(chat + '/chat', { ...ask, acceptedReceiver: undefined }, 409)
      await member(chat + '/chat', { ...ask, acceptedReceiver: model + ':2' }, 409)
      assert.equal(out.length, 0)
      assert.deepEqual(await member(chat + '/threads'), [])
      const events = await member(chat + '/chat', { ...ask, text: marker })
      thread = events[0].thread
      oldMessage = events[0].user.id
      assert.ok(events.at(-1).done)
      await member(
        chat + '/chat',
        { ...ask, thread, acceptedReceiver: undefined, scope: 'project' },
        409,
      )
      await manager(M + '/model', { ...form, name: '简称' })
      const renamed = await member(chat)
      assert.equal(renamed.models[0].revision, 1)
      assert.equal(renamed.models[0].name, '简称')
      await member(chat + '/chat', { ...ask, thread, acceptedReceiver: undefined })
      assert.ok(out.at(-1).includes(marker))
      await member(chat + '/chat', { ...ask, thread, scope: 'project' })
      assert.equal((await member(chat)).lastScope, 'project')
      await manager(chat + '/threads/' + thread, null, 404)
      await manager(chat + '/chat', { ...ask, thread }, 404)
      await platform(chat + '/threads/' + thread, null, 404)
      assert.equal((await owner(otherChat + '/manage/calls')).total, 0)
    },
  )
  await t.test(
    'recent identity required, credentials cannot travel to new URLs or protocols',
    async () => {
      await read("UPDATE sessions SET reauthenticated=now()-interval '6 min' WHERE uid=$1", manager.id)
      const edit = { ...form, revision: 2 }
      await manager(M + '/model', { ...edit, secret }, 428)
      await manager('/account/reauth', { password: manager.credentials.password })
      process.env.PI_TRUSTED_HOSTS += ',other.orbit.test'
      for (const delta of [
        { url: url + '/v1' },
        { url: 'https://other.orbit.test' },
        { protocol: 'anthropic-messages' },
      ]) {
        await manager(M + '/model', { ...edit, ...delta }, 400)
      }
      await manager(M + '/model', { ...edit, secret, url: 'https://other.orbit.test' }, 409)
      await manager(M + '/model', { ...edit, secret, url: 'https://127.0.0.1' }, 400)
      assert.equal((await manager(M)).models[0].revision, 2)
      assert.deepEqual(await read('SELECT secret FROM ai_connections WHERE id=$1', connection), raw)
      const next = await manager(M + '/model', {
        ...edit,
        secret,
        url: 'https://other.orbit.test',
        disableProject: true,
      })
      assert.equal(next.revision, 3)
      const changed = await manager(M)
      assert.equal(changed.settings.mode, 'off')
      assert.equal(changed.models[0].capabilities, null)
      assert.equal(changed.models[0].receiverRevision, 3)
      assert.equal(changed.connections[0].chat, 'https://other.orbit.test')
      assert.notEqual(changed.connections[0].id, connection)
      assert.equal(
        (await read('SELECT secret FROM ai_connections WHERE id=$1', connection))[0].secret,
        null,
      )
      await manager(M + '/model', { ...form, revision: 3, secret: randomUUID() })
      await manager(M + '/test', { model, revision: 4 })
      assert.equal((await member(chat)).mode, 'off')
      const approval = { mode: 'live', expectedDefaultModel: model, expectedModelRevision: 4 }
      await manager(M + '/settings', { ...approval, expectedDefaultModel: null }, 409)
      await manager(M + '/settings', { ...approval, expectedModelRevision: 2 }, 409)
      assert.equal((await member(chat)).mode, 'off')
      await manager(M + '/settings', approval)
      await member(chat + '/chat', { ...ask, thread }, 409)
      const receiver = model + ':4'
      await member(chat + '/chat', { ...ask, receiver, thread, acceptedReceiver: undefined }, 409)
      await member(chat + '/chat', {
        ...ask,
        receiver,
        thread,
        acceptedReceiver: receiver,
        history: [oldMessage],
      })
      assert.ok(!out.at(-1).includes(marker))
      assert.equal((await member(chat + '/threads/' + thread)).items[0].body, marker)
    },
  )
  await t.test(
    'shared rotations check displayed model set and versions; clear is explicit and isolated',
    async () => {
      const data = await manager(M),
        shared = data.models[0].connection
      const second = await manager(M + '/model', {
        ...form,
        id: undefined,
        reuse: shared,
        upstream: 'second',
      })
      const group = {
        models: [model, second.id],
        revisions: [4, 1],
        connection: shared,
        disableProject: true,
      }
      await manager(M + '/rotate', { ...group, secret, models: [model] }, 409)
      await manager(M + '/rotate', { ...group, secret, revisions: [3, 1] }, 409)
      await manager(M + '/clear', { ...group, disableProject: false }, 409)
      await manager(M + '/rotate', { ...group, secret })
      const rotated = await manager(M)
      assert.equal(rotated.settings.mode, 'off')
      assert.deepEqual(
        rotated.models.map((m) => [m.revision, m.capabilities]),
        [
          [5, null],
          [2, null],
        ],
      )
      await manager(M + '/clear', { ...group, revisions: [5, 2] })
      assert.equal((await manager(M)).connections[0].configured, false)
      await manager(M + '/test', { model, revision: 6 }, 400)
      assert.equal((await owner(otherChat + '/manage')).connections.length, 0)
      const audit = await read("SELECT * FROM platform_audit WHERE entity IN('pi-model','pi-settings')")
      const records = JSON.stringify([
        audit,
        await manager(M + '/calls'),
        await manager(M + '/overview'),
        await platform('/admin/calls'),
      ])
      for (const value of [marker, raw[0].secret, secret, manager.credentials.password])
        assert.ok(!records.includes(value))
      assert.ok(
        audit.some((e) => e.result === '拒绝' && e.reason === '需重新验证' && e.details.project === p),
      )
      assert.ok(
        audit.some(
          (e) =>
            e.action === '保存模型' && e.request_id && e.result === '成功' && e.details.project === p,
        ),
      )
      assert.ok(audit.some((e) => e.result === '拒绝' && e.details.project === other))
      assert.ok(!(await manager(M + '/calls')).rows.some((r) => 'uid' in r || 'thread' in r))
    },
  )
})

// Hold only the synthetic HTTP transport. The cancellation must arrive via
// the real revocation mechanism, before the periodic permission refresh.
async function interrupted(stub, submit, revoke, timeout = 4500) {
  const started = Promise.withResolvers(),
    aborted = Promise.withResolvers()
  let timer, finish
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => reject(Error('上游未及时中止')), timeout)
  })
  stub.respond(async ({ signal }) => {
    started.resolve()
    if (signal.aborted) aborted.resolve()
    else signal.addEventListener('abort', () => aborted.resolve(), { once: true })
    await new Promise((resolve) => {
      finish = resolve
      aborted.promise.then(resolve)
    })
    return { text: '不应写入撤权后的答复' }
  })
  const pending = submit()
  try {
    await Promise.race([
      started.promise,
      pending.then(() => {
        throw Error('请求未到达上游')
      }),
      deadline,
    ])
    await revoke()
    await Promise.race([aborted.promise, deadline])
    return await pending
  } finally {
    finish?.()
    clearTimeout(timer)
    stub.respond(() => ({ text: '正常响应' }))
  }
}

test('revoking a session, project, member, policy or credential cancels the active dispatch', async (t) => {
  const {
    f,
    read,
    stub,
    owner,
    manager,
    member,
    platform,
    role,
    p,
    P,
    chat,
    M,
    otherChat,
    other,
    ask,
    model,
  } = await setup(t)
  const alternate = await configure(f.db, other)
  const otherAsk = {
    ...ask,
    model: alternate,
    receiver: alternate + ':1',
    acceptedReceiver: alternate + ':1',
  }
  const stop = async (actor, delta, fn) => {
    const before = await read("SELECT id FROM chat_messages WHERE role='assistant'")
    const events = await interrupted(stub, () => actor(chat + '/chat', { ...ask, ...delta }), fn)
    assert.match(events.at(-1).error, /已停止|变更|重新核对/)
    assert.ok(!events.some((e) => e.done))
    assert.deepEqual(await read("SELECT id FROM chat_messages WHERE role='assistant'"), before)
    assert.equal(
      (await read('SELECT result FROM ai_calls ORDER BY id DESC LIMIT 1'))[0].result,
      '生成已取消',
    )
    return events[0].thread
  }
  await t.test(
    'test dispatch is stopped on loss of manager role but regular access is preserved',
    async () => {
      await interrupted(
        stub,
        () => manager(M + '/test', { model, revision: 1 }, [403, 409]),
        () => role('member', 2),
      )
      assert.equal((await manager(chat)).manage, false)
      assert.equal((await manager(chat + '/chat', ask)).at(-1).done.body, '正常响应')
      assert.equal((await owner(M)).models[0].tested, null)
    },
  )
  await t.test('logout interrupts only that session and does not revoke another device', async () => {
    const device = await login(f, member.credentials)
    await stop(device, {}, () => device('/auth/logout', {}))
    await device(chat, null, 401)
    assert.equal((await member(chat + '/chat', ask)).at(-1).done.body, '正常响应')
  })
  await t.test(
    'removal forgets consent, stale writes and history context after directed rejoin',
    async () => {
      const phrase = '退出前仅供本人查看的材料'
      const route = P + '/members/' + member.id
      const { target, projectVersion } = await owner(route + '/handoff')
      const thread = await stop(member, { text: phrase }, () =>
        owner(route + '/remove', { tasks: [], version: target.version, projectVersion }),
      )
      await member(chat, null, 404)
      assert.equal(
        (await read('SELECT * FROM pi_receivers WHERE project=$1 AND uid=$2', p, member.id)).length,
        0,
      )
      assert.equal((await member(otherChat + '/chat', otherAsk)).at(-1).done.body, '正常响应')
      const { code } = await owner(P + '/invites', { recipient: member.id })
      await member('/projects/join', { code })
      const fresh = await member(chat)
      assert.equal(fresh.lastReceiver, undefined)
      assert.ok(fresh.accessEpoch > 0)
      await member(chat + '/chat', ask, 409)
      await member(
        chat + '/chat',
        { ...ask, accessEpoch: fresh.accessEpoch, acceptedReceiver: undefined },
        409,
      )
      let seen
      stub.respond(({ messages }) => {
        seen = JSON.stringify(messages)
        return { text: '新会话' }
      })
      await member(chat + '/chat', { ...ask, thread, accessEpoch: fresh.accessEpoch })
      assert.ok(!seen.includes(phrase))
      assert.equal((await member(chat + '/threads/' + thread)).items[0].body, phrase)
    },
  )
  await t.test(
    'platform off and host restrictions stop requests but preserve project settings',
    async () => {
      await stop(manager, {}, () => platform('/admin/settings', { mode: 'off' }))
      await owner(M + '/test', { model, revision: 1 }, 503)
      assert.equal((await manager(otherChat)).mode, 'off')
      await platform('/admin/settings', { mode: 'live' })
      await stop(manager, {}, () => platform('/admin/settings', { allowedHosts: [] }))
      assert.deepEqual((await manager(chat)).models, [])
      await owner(M + '/test', { model, revision: 1 }, 400)
      await platform('/admin/settings', { allowedHosts: null })
      assert.equal((await manager(chat)).defaultModel, model)
      assert.equal((await manager(otherChat)).mode, 'live')
    },
  )
  await t.test(
    'project shutdown and archive stop chat immediately, archive also blocks manager tests',
    async () => {
      await stop(manager, {}, () => owner(M + '/settings', { mode: 'off' }))
      assert.equal((await manager(otherChat)).mode, 'live')
      await owner(M + '/settings', { mode: 'live' })
      const version = (await owner(P + '/board')).project.version
      await stop(manager, {}, () => owner(P + '/archive', { version }))
      assert.equal((await manager(chat)).mode, 'off')
      await manager(chat + '/chat', ask, 409)
      await owner(M + '/test', { model, revision: 1 }, [403, 409])
      await owner(P + '/restore', { version: version + 1 })
      await manager(chat + '/chat', ask, 409)
      ask.projectEpoch = (await manager(chat)).projectEpoch
      assert.ok(ask.projectEpoch > 0)
    },
  )
  await t.test('disable revokes every session and forgets the former member choice', async () => {
    await stop(manager, {}, () =>
      platform('/admin/ops/users/' + manager.id + '/disable', { reason: '账号安全' }),
    )
    await manager(chat, null, 401)
    assert.equal((await read('SELECT * FROM pi_receivers WHERE uid=$1', manager.id)).length, 0)
  })
  await t.test('clearing an active credential invalidates a pending response', async () => {
    const c = (await owner(M)).connections[0]
    await stop(owner, {}, () =>
      owner(M + '/clear', { connection: c.id, models: [model], revisions: [1], disableProject: true }),
    )
    assert.equal((await owner(chat)).mode, 'off')
    assert.deepEqual(await read("SELECT id FROM chat_messages WHERE body='不应写入撤权后的答复'"), [])
  })
  await t.test(
    'a replacement made during a test prevents the old result from certifying a new recipient',
    async () => {
      const current = otherChat + '/manage'
      const entry = (await owner(current)).models[0]
      const change = {
        id: entry.id,
        revision: entry.revision,
        protocol: entry.protocol,
        upstream: entry.upstream,
        url,
        secret: randomUUID(),
        disableProject: true,
      }
      await interrupted(
        stub,
        () => owner(current + '/test', { model: entry.id, revision: entry.revision }, [403, 409]),
        () => owner(current + '/model', change),
      )
      const updated = (await owner(current)).models[0]
      assert.ok(updated.revision > entry.revision)
      assert.equal(updated.capabilities, null)
      assert.equal(updated.tested, null)
      assert.equal((await owner(otherChat)).mode, 'off')
    },
  )
})
