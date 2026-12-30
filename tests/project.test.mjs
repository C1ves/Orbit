import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import * as Y from 'yjs'
import { agentScopes } from '@orbit/contracts'
import { client } from './agent-client.mjs'
import { fixture } from './fixture.mjs'
import { login, room } from './pi-session.mjs'

test('project roles, permission boundaries and work handover', async (t) => {
  const f = await fixture()
  t.after(() => f.cleanup())
  const read = async (sql, ...args) => (await f.db.query(sql, args)).rows[0]
  const accounts = await Promise.all(
    ['owner_a', 'lin', 'wang', 'song', 'platform', 'backup'].map(async (name) => {
      const api = await login(f, { name, password: randomUUID() }, 'register')
      return Object.assign(api, { id: (await api('/me')).user.id })
    }),
  )
  const [a, b, c, d, ops, e] = accounts
  await f.db.query('UPDATE users SET admin=true WHERE id=$1', [ops.id])
  const p = (await a('/projects', { name: '项目 A' })).id
  const other = (await a('/projects', { name: '项目 B' })).id
  const P = '/projects/' + p,
    B = '/projects/' + other,
    O = '/admin/ops/projects/' + p
  const invite = await a(P + '/invites', {}),
    another = await a(B + '/invites', {})
  const board = (user = a) => user(P + '/board')
  const role = (who, role, version = 1, status = 200, actor = a) =>
    actor(P + '/members/' + who.id + '/role', { role, version }, status, 'PATCH')
  const join = (user, via = invite, status = 200) => user('/projects/join', { code: via.code }, status)
  const handoff = async (actor, target) => {
    const {
      target: member,
      tasks,
      projectVersion,
    } = await actor(P + '/members/' + target.id + '/handoff')
    return {
      version: member.version,
      projectVersion,
      tasks: tasks.map(({ id, version }) => ({ id, version })),
    }
  }
  const action = (actor, t, action, version, status = 200) =>
    actor(P + '/tasks/' + t + '/actions', { action, version, reason: '请补充说明' }, status)
  const make = async (assignee, actor = b, title = '交付内容') =>
    (await actor(P + '/tasks', { key: randomUUID(), title, assignee: assignee.id })).id
  await t.test(
    'one account has different roles across two projects, admin sees no project contents',
    async () => {
      for (const actor of [b, c, d]) {
        await join(actor)
        await join(actor, another)
      }
      await role(b, 'admin')
      await role(d, 'admin')
      await join(b)
      assert.equal((await board(b)).project.role, 'admin')
      assert.equal((await b(B + '/board')).project.role, 'member')
      await b(B + '/invites', {}, 403)
      await b(B + '/tasks', { title: '指派', assignee: d.id, key: randomUUID() }, 403)
      await c(P + '/invites', null, 403)
      await b(P + '/members/' + d.id + '/handoff', null, 403)
      await role(d, 'member', 2, 403, b)
      await ops(P + '/board', null, 404)
      await ops(P + '/activity', null, 404)
      await ops(P + '/invites', {}, 404)
      assert.equal(JSON.stringify(await board()).includes(invite.code), false)
      await b(P, { name: '活动发布', timezone: 'Asia/Shanghai', version: 1 }, 200, 'PATCH')
      await a(P, { name: '旧版本', timezone: 'Asia/Shanghai', version: 1 }, 409, 'PATCH')
      const old = await b(P + '/invites', {})
      await role(b, 'member', 2)
      await join(e, old, 400)
      await b(P, { name: '旧页面', timezone: 'UTC', version: 2 }, 403, 'PATCH')
      await role(b, 'admin', 3)
    },
  )
  await t.test(
    'full access is a role-bound snapshot across rotation, promotion and demotion',
    async () => {
      const path = B + '/agents'
      const data = { name: '个人工作端', preset: 'full', expectedManage: false }
      const limited = await b(path, data)
      const limitedClient = client(f, limited.token)
      const all = Object.keys(agentScopes).sort()
      const ordinary = all.filter((scope) => scope !== 'tasks:assign')
      const scopes = async (api) => (await api.init()).scopes.sort()
      assert.deepEqual(await scopes(limitedClient), ordinary)
      const change = (role, version) =>
        a(B + '/members/' + b.id + '/role', { role, version }, 200, 'PATCH')
      await change('admin', 1)
      await b(path, data, 409)
      assert.deepEqual(await scopes(limitedClient), ordinary)
      await limitedClient('/tasks', { title: '不可代派', assignee: a.id }, 403)
      const rotated = await b(path + '/' + limited.grant.id + '/rotate', { days: 7 })
      assert.deepEqual(await scopes(client(f, rotated.token)), ordinary)
      const manager = await b(path, { ...data, expectedManage: true })
      const elevated = client(f, manager.token)
      assert.deepEqual(await scopes(elevated), all)
      await elevated('/tasks', { title: '分派核对工作', assignee: a.id })
      await change('member', 2)
      assert.deepEqual(await scopes(elevated), ordinary)
      await change('admin', 3)
      assert.deepEqual(await scopes(elevated), ordinary)
      await change('member', 4)
      await elevated('/tasks', { title: '不可代派', assignee: a.id }, 403)
    },
  )
  await t.test('invite preview, expiry, explicit revocation and duplicate joins', async () => {
    const old = await b(P + '/invites', {})
    const view = await e('/projects/join/preview', { code: old.code })
    assert.equal(view.name, '活动发布')
    await b(P + '/invites/' + old.id, null, 200, 'DELETE')
    await join(e, old, 400)
    const expired = await b(P + '/invites', {})
    await f.db.query("UPDATE invites SET expires=now()-interval '1 second' WHERE id=$1", [expired.id])
    await join(e, expired, 400)
    await join(b)
    assert.equal((await board(b)).project.role, 'admin')
  })
  const todo = await make(c),
    doing = await make(c),
    review = await make(c),
    done = await make(c)
  await t.test(
    'a changed handover list is rejected atomically, review and completed authors remain',
    async () => {
      await action(b, doing, 'start', 1, 403)
      for (const id of [doing, review, done]) await action(c, id, 'start', 1)
      for (const id of [review, done]) await action(c, id, 'submit', 2)
      await action(d, done, 'approve', 3)
      await action(b, done, 'archive', 4)
      const route = P + '/members/' + c.id + '/remove'
      const before = await handoff(b, c)
      const late = await make(c)
      await b(route, { ...before, recipient: d.id }, 409)
      assert.equal((await board(c)).tasks.filter((t) => t.assignee === c.id).length, 5)
      const fresh = await handoff(b, c)
      await b(route, { ...fresh, recipient: d.id, unassign: [todo, late] })
      await c(P + '/board', null, 404)
      assert.equal((await c(B + '/board')).project.id, other)
      const now = await board(),
        task = (id) => now.tasks.find((t) => t.id === id)
      assert.equal(task(todo).assignee, null)
      assert.equal(task(doing).state, 'doing')
      assert.equal(task(doing).assignee, d.id)
      assert.equal(task(review).state, 'review')
      assert.equal(task(review).assignee, d.id)
      assert.equal(task(done).assignee, c.id)
      assert.equal(task(done).archived, true)
      assert.equal(
        (await a(P + '/tasks/' + review)).events.find((e) => e.action === 'submit').actor,
        c.id,
      )
      await action(b, review, 'return', 4)
      await action(d, review, 'submit', 5)
      await join(c, invite, 403)
      const again = await b(P + '/invites', { recipient: c.id })
      await join(e, again, 400)
      await join(c, again)
      assert.equal((await board(c)).project.role, 'member')
      assert.equal((await board(c)).project.access_epoch, 2)
    },
  )
  await t.test(
    'self departure only releases tasks, a demoted manager cannot continue a mutation',
    async () => {
      const task = await make(c)
      await action(c, task, 'start', 1)
      await action(c, task, 'submit', 2)
      const form = await handoff(c, c)
      await c(P + '/leave', { ...form, recipient: b.id }, 403)
      await c(P + '/leave', form)
      const row = (await board()).tasks.find((t) => t.id === task)
      assert.equal(row.assignee, null)
      assert.equal(row.state, 'todo')
      await join(c)
      await a(P + '/members/' + a.id + '/handoff', null, 403)
      await a(P + '/members/' + d.id + '/handoff', null, 403)
    },
  )
  await t.test(
    'a live room is saved before archive, then archived departures resolve on restoration',
    async () => {
      const last = await make(c)
      await action(c, last, 'start', 1)
      const resource = (await board()).resources[0].id
      const editor = await room(f, c, p, resource)
      try {
        editor.doc.getText('source').insert(0, '需要保留的未落盘内容')
        await editor.sync()
        await a(P + '/archive', { version: 2 })
      } finally {
        await editor.close()
      }
      const doc = new Y.Doc()
      Y.applyUpdate(doc, (await read('SELECT snapshot FROM resources WHERE id=$1', resource)).snapshot)
      assert.equal(doc.getText('source').toString(), '需要保留的未落盘内容')
      doc.destroy()
      await a(P + '/invites', {}, 409)
      const archivedVersion = (await board()).members.find((m) => m.id === c.id).version
      await role(c, 'admin', archivedVersion, 409)
      const demo = await f.inject({
        method: 'POST',
        url: '/api' + P + '/tasks',
        headers: {
          origin: f.address,
          cookie: c.cookie,
          'x-orbit': '1',
          'x-orbit-membership': String(c.id),
        },
        payload: { title: '归档前的排队任务', key: randomUUID() },
      })
      assert.equal(demo.statusCode, 409)
      assert.match(demo.json().message, /访问状态/)
      await b(P + '/tasks', { key: randomUUID(), title: '不可写' }, 409)
      await b(P + '/resources', { key: randomUUID(), kind: 'doc', name: '不可写' }, 409)
      await c(P + '/tasks/' + last + '/comments', { key: randomUUID(), body: '不可写' }, 409)
      await b(P + '/members/' + c.id + '/remove', await handoff(b, c))
      assert.equal((await board()).tasks.find((t) => t.id === last).state, 'doing')
      await a(P + '/restore', { version: 3 })
      assert.equal((await board()).tasks.find((t) => t.id === last).state, 'todo')
      await join(e, invite, 400)
    },
  )
  await t.test(
    'transfer approval is atomic, normal and exceptional handovers respect actual roles',
    async () => {
      const coordination = await b(P + '/agents', { name: '项目协作端', preset: 'coordinate' })
      const granted = async () =>
        (await b(P + '/agents')).grants.find((g) => g.id === coordination.grant.id)
      const propose = () => a(P + '/transfer', { candidate: b.id, version: 4 })
      let x = await propose()
      await b(P + '/decline', { transfer: x.id, version: 4 })
      x = await propose()
      await a(P + '/cancel', { transfer: x.id, version: 4 })
      x = await propose()
      await f.db.query("UPDATE handovers SET expires=now()-interval '1 second' WHERE id=$1", [x.id])
      await b(P + '/accept', { transfer: x.id, version: 4 }, 409)
      x = await propose()
      const result = await Promise.all(
        [1, 2].map(() => b(P + '/accept', { transfer: x.id, version: 4 }, [200, 409])),
      )
      assert.equal(result.filter((r) => r.ok).length, 1)
      assert.equal((await board()).project.role, 'member')
      assert.equal((await board()).project.creator, a.id)
      assert.equal((await board(d)).project.role, 'admin')
      assert.equal((await board(b)).project.role, 'owner')
      assert.ok((await granted()).scopes.includes('tasks:assign'))
      const reason = '离职后的项目交接'
      await ops(O + '/transfer', { candidate: a.id, version: 5, reason }, 403)
      await ops('/admin/ops/users/' + b.id + '/disable', { reason })
      await ops(O + '/transfer', { candidate: ops.id, version: 5, reason }, 403)
      const exception = await ops(O + '/transfer', { candidate: d.id, version: 5, reason })
      await a(P + '/accept', { transfer: exception.id, version: 5 }, 403)
      await d(P + '/accept', { transfer: exception.id, version: 5 })
      const { project } = await board()
      assert.equal(project.creator, a.id)
      assert.equal(project.owner, d.id)
      await ops(P + '/board', null, 404)
      assert.equal(JSON.stringify((await d(P + '/activity')).events).includes(reason), false)
    },
  )
  await t.test('metadata changes keep an offer visible, archive still permits revocation', async () => {
    const version = (await board(d)).project.version
    const offer = await d(P + '/transfer', { candidate: a.id, version })
    await d(P, { name: '调整后的活动名称', timezone: 'UTC', version }, 200, 'PATCH')
    assert.equal((await board()).transfer.id, offer.id)
    await a(P + '/accept', { transfer: offer.id, version }, 409)
    await a(P + '/accept', { transfer: offer.id, version: version + 1 })
    const { version: previous } = await role(
      d,
      'admin',
      (await board()).members.find((m) => m.id === d.id).version,
    )
    await a(P + '/archive', { version: version + 2 })
    await role(d, 'member', previous)
    assert.equal((await board(d)).project.role, 'member')
    await a(P + '/members/' + d.id + '/remove', await handoff(a, d))
    await d(P + '/board', undefined, 404)
  })
})
