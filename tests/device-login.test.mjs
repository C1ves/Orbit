import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { roomIdentity } from '@orbit/contracts'
import { digest } from '../apps/api/src/db.ts'
import { fixture } from './fixture.mjs'
import { login } from './pi-session.mjs'
import { client } from './agent-client.mjs'

test('device authorization uses the existing project grants, with one exchange per browser approval', async (t) => {
  const f = await fixture()
  t.after(() => f.cleanup())
  const password = randomUUID()
  const owner = await login(f, { name: 'teamowner', password }, 'register')
  const member = await login(f, { name: 'planner', password: randomUUID() }, 'register')
  const name = '共享资料'
  const project = (await owner('/projects', { name })).id
  const other = (await owner('/projects', { name: '其他资料' })).id
  const base = '/projects/' + project
  await member('/projects/join', await owner(base + '/invites', {}))
  const headers = { 'content-type': 'application/x-www-form-urlencoded' }
  const run = (path, payload, extra = {}) =>
    f.inject({
      method: 'POST',
      url: '/api/device/' + path,
      headers: { ...headers, ...extra },
      payload: typeof payload === 'string' ? payload : new URLSearchParams(payload).toString(),
    })
  const code = (settings = {}) =>
    run('code', { client_id: 'orbit-cli', device_name: 'Orbit CLI · Linux', ...settings })
  const poll = (device_code, extra = {}) =>
    run(
      'token',
      {
        device_code,
        client_id: 'orbit-cli',
        grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
      },
      extra,
    )
  const fail = async (operation, error) => {
    const res = await operation
    assert.equal(res.statusCode, 400)
    assert.equal(res.json().error, error)
    assert.ok(!res.body.includes('access_token'))
  }
  const ready = (id) =>
    f.db.query("UPDATE device_authorizations SET poll_after=now()-interval '1 second' WHERE id=$1", [id])
  const revoke = async (token, status = 200) => {
    const res = await f.inject({
      method: 'POST',
      url: '/api/device/revoke',
      headers: { authorization: 'Bearer ' + token },
    })
    assert.equal(res.statusCode, status)
    if (status === 200) assert.deepEqual(res.json(), { ok: true })
  }
  const begin = async (api = owner) => {
    const res = await code()
    assert.equal(res.statusCode, 200)
    assert.equal(res.headers['cache-control'], 'no-store')
    const { device_code, user_code, verification_uri, interval, expires_in } = res.json()
    assert.equal(verification_uri, f.address + '/device')
    assert.equal(interval, 3)
    assert.equal(expires_in, 600)
    assert.ok(/^odc_[a-zA-Z0-9_-]{43}$/.test(device_code))
    assert.ok(/^[BCDFGHJKLMNPQRSTVWXZ]{4}-[BCDFGHJKLMNPQRSTVWXZ]{4}$/.test(user_code))
    const {
      id,
      device_name,
      expires,
      server_time,
      user_code: echo,
    } = await api('/device/inspect', { user_code: user_code.toLowerCase().replace('-', ' ') })
    assert.equal(device_name, 'Orbit CLI · Linux')
    const remaining = Date.parse(expires) - Date.parse(server_time)
    assert.ok(remaining > 0 && remaining <= expires_in * 1000 && user_code === echo)
    const { user, projects } = await api('/me')
    const membership = roomIdentity(
      user.id,
      projects.find((p) => p.id === project),
    )
    const input = {
      id,
      user_code,
      name: '自动化助手',
      approve: true,
      project,
      membership,
      expectedManage: api === owner,
      preset: 'read',
      extras: ['files:read'],
      days: 1,
    }
    return {
      id,
      device_code,
      user_code,
      input,
      approve: (changes = {}, status = 200) => api('/device/decision', { ...input, ...changes }, status),
      deny: (status = 200) => api('/device/decision', { id, user_code, approve: false }, status),
      next: async () => {
        await ready(id)
        return poll(device_code)
      },
    }
  }
  await t.test(
    'CLI endpoints exclude browser credentials, redirects, duplicate fields and unknown origins',
    async () => {
      const data = { client_id: 'orbit-cli' }
      for (const extra of [
        { origin: f.address },
        { cookie: owner.cookie },
        { 'x-orbit': '1' },
        { 'x-orbit-membership': '1' },
        { host: 'untrusted.example' },
      ])
        assert.equal((await run('code', data, extra)).statusCode, 403)
      assert.equal((await run('code', data, { authorization: 'Bearer dummy' })).statusCode, 401)
      assert.equal((await run('code?value=1', data)).statusCode, 400)
      assert.equal(
        (await run('code', JSON.stringify(data), { 'content-type': 'application/json' })).statusCode,
        415,
      )
      await fail(code({ client_id: 'other' }), 'invalid_request')
      await fail(code({ device_name: 'agent\ninjected' }), 'invalid_request')
      await fail(run('code', 'client_id=orbit-cli&client_id=orbit-cli'), 'invalid_request')
      assert.equal((await run('inspect', {})).statusCode, 403)
      const guest = await f.inject({
        url: '/api/device/inspect',
        method: 'POST',
        headers: { origin: f.address, 'x-orbit': '1' },
        payload: {},
      })
      assert.equal(guest.statusCode, 401)
      f.origins.push('http://orbit.example')
      assert.equal((await run('code', data, { host: 'orbit.example' })).statusCode, 403)
      f.origins.push('http://localhost')
    },
  )
  await t.test('throttling survives polls and denial is final', async () => {
    const d = await begin()
    await fail(poll(d.device_code, { host: 'localhost' }), 'invalid_grant')
    await fail(poll(d.device_code), 'slow_down')
    const {
      rows: [row],
    } = await f.db.query('SELECT poll_seconds FROM device_authorizations WHERE id=$1', [d.id])
    assert.equal(row.poll_seconds, 8)
    await fail(d.next(), 'authorization_pending')
    await fail(poll(d.device_code), 'slow_down')
    await d.approve({ id: randomUUID() }, 404)
    assert.deepEqual(await d.deny(), { ok: true, approved: false })
    await d.approve({}, 409)
    await fail(d.next(), 'access_denied')
    await fail(d.next(), 'invalid_grant')
  })
  await t.test('expired code cannot be inspected, accepted, or exchanged', async () => {
    const d = await begin()
    await f.db.query("UPDATE device_authorizations SET expires=now()-interval '1 second' WHERE id=$1", [
      d.id,
    ])
    await owner('/device/inspect', { user_code: d.user_code }, 410)
    await d.approve({}, 410)
    await fail(d.next(), 'expired_token')
  })
  await t.test('fresh browser verification, strict scopes and atomic redemption', async () => {
    const d = await begin()
    await d.approve({ name: '设备 ' + d.user_code.toLowerCase().replace('-', ' ') }, 400)
    await d.approve({ membership: 'stale' }, 409)
    await d.approve({ expectedManage: false }, 409)
    await d.approve({ extras: ['files:read', 'files:revise'] }, 400)
    await f.db.query("UPDATE sessions SET reauthenticated=now()-interval '10 minutes' WHERE uid=$1", [
      (await owner('/me')).user.id,
    ])
    await d.approve({}, 428)
    assert.deepEqual(await d.approve({ password }), { ok: true, approved: true })
    await d.deny(409)
    const {
      rows: [row],
    } = await f.db.query('SELECT * FROM device_authorizations WHERE id=$1', [d.id])
    assert.equal(row.device_hash, digest(d.device_code))
    for (const value of [password, d.user_code, d.device_code, owner.cookie])
      assert.ok(!JSON.stringify(row).includes(value))
    assert.equal((await owner(base + '/agents')).grants.length, 0)
    await ready(d.id)
    const results = await Promise.all([poll(d.device_code), poll(d.device_code), poll(d.device_code)])
    assert.deepEqual(results.map((r) => r.statusCode).sort(), [200, 400, 400])
    const body = results.find((r) => r.statusCode === 200).json()
    assert.equal(body.token_type, 'Bearer')
    assert.equal(body.expires_in, 86400)
    const token = body.access_token
    assert.ok(/^orb_[a-zA-Z0-9_-]{43}$/.test(token))
    assert.deepEqual(body.scope.split(' '), ['tasks:read', 'files:read'])
    const cli = client(f, token)
    const me = await cli.init()
    assert.equal(me.project.id, project)
    await cli('/api/v1/projects/' + other + '/inbox', undefined, 404)
    await cli('/tasks', { title: '只读' }, 403)
    const { grants } = await owner(base + '/agents')
    assert.equal(grants.length, 1)
    assert.deepEqual(grants[0].scopes, me.scopes)
    const { rows: stored } = await f.db.query('SELECT * FROM agent_grants')
    assert.equal(stored[0].fingerprint, digest(token))
    assert.ok(stored[0].device_issued)
    const { rows: events } = await f.db.query('SELECT * FROM platform_audit')
    for (const value of [password, token, d.device_code, d.user_code])
      assert.ok(!JSON.stringify([stored, events]).includes(value))
    await revoke(token)
    await revoke(token)
    await cli('/api/v1/me', undefined, 401)
    assert.ok((await owner(base + '/agents')).grants[0].revoked)
  })
  await t.test('rotation and manual integrations are independent of device logout', async () => {
    const manual = await owner(base + '/agents', { name: '自动化接入' })
    await revoke(manual.token)
    await client(f, manual.token).init()
    const d = await begin()
    await d.approve()
    const token = (await d.next()).json().access_token
    const grant = (await owner(base + '/agents')).grants[0]
    const rotated = await owner(base + '/agents/' + grant.id + '/rotate', { days: 1 })
    await client(f, token)('/api/v1/me', undefined, 401)
    await revoke(token)
    await revoke(rotated.token)
    await client(f, rotated.token).init()
  })
  await t.test('a role change and reversal still invalidates the previous consent', async () => {
    const uid = (await member('/me')).user.id
    const d = await begin(member)
    await d.approve()
    const role = base + '/members/' + uid + '/role'
    await owner(role, { role: 'admin', version: 1 }, 200, 'PATCH')
    await owner(role, { role: 'member', version: 2 }, 200, 'PATCH')
    await fail(d.next(), 'access_denied')
    assert.equal((await member(base + '/agents')).grants.length, 0)
  })
  await t.test('racing decisions are serialized, and browser attempts are rate-limited', async () => {
    const d = await begin(member)
    const states = await Promise.all([d.approve({}, [200, 409]), d.deny([200, 409])])
    assert.equal(states.filter((item) => item.ok).length, 1)
    const tokenResponse = await d.next()
    if (states.some((item) => item.approved)) {
      assert.equal(tokenResponse.statusCode, 200)
      await revoke(tokenResponse.json().access_token)
    } else assert.equal(tokenResponse.json().error, 'access_denied')
    const observer = await login(f, { name: 'shortcode_user', password: randomUUID() }, 'register')
    const input = { user_code: 'BBBB-BBBB' }
    for (let i = 0; i < 10; i++) await observer('/device/inspect', input, [404, 409])
    await observer('/device/inspect', input, 429)
  })
  await t.test('member cannot approve management, and logout cancels unclaimed approval', async () => {
    const d = await begin(member)
    await d.approve({ preset: 'coordinate' }, 403)
    await d.approve({ project: other }, 404)
    await d.approve()
    await member('/auth/logout', {})
    await fail(d.next(), 'access_denied')
  })
  await t.test('trash and restore cannot revive an approval, archive blocks new access', async () => {
    const d = await begin()
    await d.approve()
    await owner(base + '/trash', { name, version: 1 })
    await owner('/project-trash/' + project + '/restore', { version: 2 })
    await fail(d.next(), 'access_denied')
    const after = await begin()
    await owner(base + '/archive', { version: 3 })
    await after.approve({}, 409)
  })
})
