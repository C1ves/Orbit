import * as Y from 'yjs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID as key } from 'node:crypto'
import { fixture } from './fixture.mjs'
import { transaction } from '../apps/api/src/db.ts'
process.env.PI_MODE = 'off'
test('PostgreSQL + Fastify', async (t) => {
  const f = await fixture()
  t.after(() => f.cleanup())
  await t.test(
    'browser writes, collaboration and discovery share the validated site address',
    async () => {
      const second = 'http://192.0.2.22:4380'
      f.origins.push(second)
      try {
        // A second configured host cannot submit a request to the first host.
        for (const origin of [second, 'null', 'https://other.example']) {
          for (const [url, method] of [
            ['/api/auth/register', 'POST'],
            ['/collab', 'GET'],
          ]) {
            const result = await f.inject({ url, method, headers: { origin, 'x-orbit': '1' } })
            assert.equal(result.statusCode, 403)
          }
        }
        const proxyHeaders = {
          'x-forwarded-proto': 'https',
          'x-forwarded-host': 'other.example',
          'x-forwarded-for': '192.0.2.20',
        }
        const discovery = await f.inject({ url: '/openapi.json', headers: proxyHeaders })
        assert.equal(discovery.json().servers[0].url, f.address + '/api/v1')
        for (const url of ['/api/me', '/api/v1/me', '/openapi.json', '/AGENT.md', '/collab']) {
          const result = await f.inject({ url, headers: { host: 'other.example', ...proxyHeaders } })
          assert.equal(result.statusCode, 403)
        }
      } finally {
        f.origins.pop()
      }
    },
  )
  const session = () => {
    let cookie = ''
    return async (path, payload, status = 200, method = payload ? 'POST' : 'GET') => {
      const r = await f.inject({
        method,
        url: '/api' + path,
        payload,
        headers: { origin: f.address, 'x-orbit': '1', cookie },
      })
      if (r.headers['set-cookie']) cookie = r.headers['set-cookie'].split(';')[0]
      if (status) assert.equal(r.statusCode, status, path + r.body.slice(0, 200))
      return { ...r.json(), status: r.statusCode }
    }
  }
  const a = session(),
    b = session(),
    x = session()
  const pass = (name) => ({ name, password: 'orbit-test-123-2026' })
  await t.test('session and origin checks', async () => {
    await a('/me', null, 401)
    assert.equal(
      (await f.inject({ url: '/api/auth/register', method: 'POST', payload: pass('alpha') })).statusCode,
      403,
    )
    for (const [s, n] of [
      [a, 'alpha'],
      [b, 'bravo'],
      [x, 'charlie'],
    ])
      await s('/auth/register', pass(n))
    await a('/auth/logout', {})
    await a('/me', null, 401)
    await a('/auth/login', pass('alpha'))
    assert.match(
      (await f.db.query("SELECT password FROM users WHERE name='alpha'")).rows[0].password,
      /^\$argon2id/,
    )
  })
  const p = '/projects/' + (await a('/projects', { name: '校园开放日网站' })).id
  const uid = (await b('/me')).user.id
  const board = async () => a(p + '/board')
  await t.test('invites, replay, revocation and membership', async () => {
    const issued = await a(p + '/invites', {})
    const invite = { code: issued.code }
    await b('/projects/join', invite)
    await b('/projects/join', invite)
    assert.equal((await board()).members.length, 2)
    await a(p + '/invites/' + issued.id, null, 200, 'DELETE')
    await x('/projects/join', invite, 400)
    await x(p + '/board', null, 404)
    await b(p + '/invites', {}, 403)
  })
  const doc = new Y.Doc(),
    source = key(),
    resourceId = (await board()).resources[1].id
  const shape = new Y.Map()
  shape.set('text', new Y.Text('导航'))
  doc.getMap('shapes').set(source, shape)
  await f.db.query('UPDATE resources SET snapshot=$1 WHERE id=$2', [
    Buffer.from(Y.encodeStateAsUpdate(doc)),
    resourceId,
  ])
  doc.destroy()
  const create = { title: '导航', assignee: uid, key: key(), link: { resource: resourceId, source } }
  const base = p + '/tasks'
  let item
  await t.test('atomic creation and idempotency', async () => {
    await b(base, { ...create, assignee: (await a('/me')).user.id }, 403)
    const ids = await Promise.all([a(base, create), b(base, { ...create, key: key() }), a(base, create)])
    assert.equal(new Set(ids.map((i) => i.id)).size, 1)
    item = base + '/' + ids[0].id
    await a(base, { ...create, title: '不同' }, 409)
    await a(base, { ...create, key: key(), link: null }, 400)
    await a(base, { ...create, key: key(), link: undefined, assignee: (await x('/me')).user.id }, 409)
    const other = (await x('/projects', { name: '其他' })).id
    const resource = (await x('/projects/' + other + '/board')).resources[0].id
    await a(base, { ...create, key: key(), link: { resource, source: key() } }, 404)
    assert.equal((await board()).tasks.length, 1)
    assert.equal((await board()).links.length, 1)
    await assert.rejects(
      transaction(f.db, async (c) => {
        await c.query("UPDATE tasks SET title='rollback'")
        throw Error('rollback')
      }),
    )
    assert.equal((await board()).tasks[0].title, '导航')
  })
  await t.test('comment authorship and transitions', async () => {
    const action = item + '/actions'
    await x(item, null, 404)
    await a(action, { version: 1, action: 'start' }, 403)
    await b(action, { version: 1, action: 'start' })
    await a(item, { version: 2 }, 409, 'DELETE')
    const comment =
      item + '/comments/' + (await b(item + '/comments', { key: key(), body: '提交了' })).id
    await a(comment, { body: '冒充' }, 403, 'PATCH')
    await b(comment, { body: '已经提交' }, 200, 'PATCH')
    await b(action, { version: 2, action: 'submit' })
    await b(action, { version: 3, action: 'approve' }, 403)
    await a(action, { version: 3, action: 'return' }, 400)
    await a(action, { version: 3, action: 'return', reason: '遮挡按钮' })
    await b(action, { version: 4, action: 'submit' })
  })
  await t.test('one outcome for two decisions on version 5', async () => {
    const res = await Promise.all(
      ['approve', 'return'].map((action) =>
        a(item + '/actions', { action, version: 5, reason: '退回' }, 0),
      ),
    )
    assert.deepEqual(res.map((r) => r.status).sort(), [200, 409])
    const history = await b(item)
    assert.equal(history.events.length, 6)
    assert.equal(history.events[0].current, (await board()).tasks[0].state)
    assert.equal(history.comments[0].body, '已经提交')
  })
  await t.test(
    'the owner can archive, restore and delete a finished task, regular members cannot',
    async () => {
      const { id } = await a(base, { key: key(), title: '分发物料', assignee: uid })
      const path = base + '/' + id,
        actions = path + '/actions'
      await a(actions, { action: 'archive', version: 1 }, 409)
      await b(actions, { action: 'start', version: 1 })
      await b(actions, { action: 'submit', version: 2 })
      await a(actions, { action: 'approve', version: 3 })
      await b(actions, { action: 'archive', version: 4 }, 403)
      await a(actions, { action: 'archive', version: 4 })
      assert.equal((await b(path + '/summary')).tasks[0].archived, true)
      await a(actions, { action: 'unarchive', version: 4 }, 409)
      await a(actions, { action: 'unarchive', version: 5 })
      assert.deepEqual(
        (await b(path)).events.slice(0, 2).map((e) => e.action),
        ['unarchive', 'archive'],
      )
      const task = (await board()).tasks.find((t) => t.id === id)
      assert.equal(task.archived, false)
      assert.equal(task.state, 'done')
      await b(path, { version: 6 }, 403, 'DELETE')
      await a(path, { version: 6 }, 200, 'DELETE')
      await b(path, null, 404)
    },
  )
  await t.test('project administrators can delete only pending or finished tasks', async () => {
    const role = p + '/members/' + uid + '/role'
    const create = async () =>
      base + '/' + (await a(base, { key: key(), title: '整理讲义', assignee: uid })).id
    const pending = await create()
    await b(pending, { version: 1 }, 403, 'DELETE')
    const admin = await a(role, { role: 'admin', version: 1 }, 200, 'PATCH')
    await b(pending, { version: 1 }, 200, 'DELETE')
    const path = await create()
    await b(path + '/actions', { action: 'start', version: 1 })
    await b(path, { version: 2 }, 409, 'DELETE')
    await b(path + '/actions', { action: 'submit', version: 2 })
    await b(path, { version: 3 }, 409, 'DELETE')
    await a(path + '/actions', { action: 'approve', version: 3 })
    await b(path, { version: 3 }, 409, 'DELETE')
    await b(path, { version: 4 }, 200, 'DELETE')
    const deleted = await f.db.query(
      "SELECT actor FROM task_events WHERE action='delete' AND actor=$1",
      [uid],
    )
    assert.equal(deleted.rowCount, 2)
    await a(role, { role: 'member', version: admin.version }, 200, 'PATCH')
    await b(await create(), { version: 1 }, 403, 'DELETE')
  })
})
