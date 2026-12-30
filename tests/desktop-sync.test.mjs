import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID as key } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import * as Y from 'yjs'
import { applyPull } from '@orbit/contracts'
import { login, room } from './pi-session.mjs'

process.env.PI_MODE = 'off'
const { fixture } = await import('./fixture.mjs')
test('durable, membership-scoped project sync and Yjs seeds', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'orbit-sync-'))
  process.env.ORBIT_UPLOADS = dir
  const f = await fixture()
  t.after(async () => {
    await f.cleanup()
    await rm(dir, { recursive: true, force: true })
  })
  const a = await login(f, { name: 'owner', password: key() }, 'register')
  const b = await login(f, { name: 'alice', password: key() }, 'register')
  const c = await login(f, { name: 'outsider', password: key() }, 'register')
  const { id: p } = await a('/projects', { name: '同步演练' })
  const root = '/projects/' + p
  const member = (await b('/me')).user.id
  await b('/projects/join', { code: (await a(root + '/invites', {})).code })
  let local
  const pull = async (cursor = local?.cursor, api = a) =>
    api(root + '/sync' + (cursor ? '?cursor=' + cursor : ''))
  async function reconcile(delta) {
    local = applyPull(local, delta)
    assert.deepEqual(local.board, await a(root + '/board'))
    assert.deepEqual(local.files, await a(root + '/files'))
  }
  await reconcile(await pull())
  const start = local.cursor
  const doc = local.board.resources.find((r) => r.kind === 'doc')
  const url = '/api' + root + '/resources/' + doc.id + '/snapshot'
  const snapshot = (api) => f.inject({ method: 'GET', url, headers: { cookie: api.cookie } })
  await t.test(
    'initial snapshot, authorization, user-bound cursors and missing base recovery',
    async () => {
      assert.deepEqual(await pull(), { base: start, cursor: start })
      assert.ok((await pull('invalid')).board)
      assert.ok((await pull(start, b)).board)
      assert.throws(() => applyPull(undefined, { base: start, cursor: start }), /重新同步/)
      await c(root + '/sync?cursor=' + start, null, 404)
      assert.equal((await snapshot(c)).statusCode, 404)
      const r = await snapshot(a)
      assert.equal(r.headers['x-orbit-resource'], doc.publicId)
      assert.equal(r.headers['cache-control'], 'no-store')
      assert.equal(Number(r.headers['x-orbit-revision']), doc.revision)
      const seed = new Y.Doc()
      Y.applyUpdate(seed, r.rawPayload)
      assert.equal(seed.getText('source').length, 0)
      seed.destroy()
    },
  )
  const task = await b(root + '/tasks', { title: '第一条', key: key() })
  const folder = await b(root + '/files/folders', { name: '空目录', key: key() })
  const batch = (action) => a(root + '/files/batch', { key: key(), action, ids: [folder.id] })
  await t.test('new empty folder, task and renamed resource arrive once', async () => {
    await b(root + '/resources/' + doc.id, { name: '项目手册' }, 200, 'PATCH')
    const delta = await pull()
    assert.equal(delta.base, start)
    assert.equal(delta.header, undefined)
    assert.deepEqual(
      delta.files.put.map((x) => x.id),
      [folder.id],
    )
    assert.deepEqual(
      delta.tasks.put.map((x) => x.id),
      [task.id],
    )
    assert.deepEqual(
      delta.resources.put.map((x) => x.id),
      [doc.id],
    )
    assert.deepEqual(await pull(), delta)
    await reconcile(delta)
  })
  await t.test('edits are coalesced and binary seed contains the live identities', async () => {
    const r = await room(f, b, p, doc.id)
    r.doc.getText('source').insert(0, '共同计划')
    await r.sync()
    await r.close()
    await a(root + '/tasks/' + task.id, { version: 1, title: '第二条' }, 200, 'PATCH')
    await a(root + '/tasks/' + task.id, { version: 2, title: '第三条' }, 200, 'PATCH')
    await batch('trash')
    const delta = await pull()
    assert.equal(delta.tasks.put.length, 1)
    assert.equal(delta.tasks.put[0].title, '第三条')
    assert.ok(delta.files.put[0].trashed)
    assert.ok(delta.resources.put[0].revision > doc.revision)
    const copy = new Y.Doc()
    const binary = (await snapshot(a)).rawPayload
    Y.applyUpdate(copy, binary)
    Y.applyUpdate(copy, binary)
    assert.equal(copy.getText('source').toString(), '共同计划')
    copy.destroy()
    await reconcile(delta)
  })
  await t.test('restart, hard deletion, soft deletion and access changes', async () => {
    const previous = local.cursor
    await f.restart()
    assert.deepEqual(await pull(), { base: previous, cursor: previous })
    await batch('purge')
    await a(root + '/tasks/' + task.id, { version: 3 }, 200, 'DELETE')
    const delta = await pull()
    assert.deepEqual(delta.files, { put: [], remove: [folder.id] })
    assert.deepEqual(delta.tasks, { put: [], remove: [task.id] })
    await reconcile(delta)
    const before = await pull('fresh', b)
    const plan = await a(root + '/members/' + member + '/handoff')
    await a(root + '/members/' + member + '/remove', {
      version: plan.target.version,
      projectVersion: plan.projectVersion,
      tasks: [],
    })
    await b(root + '/sync?cursor=' + before.cursor, null, 404)
    assert.equal((await snapshot(b)).statusCode, 404)
    const change = await pull()
    assert.ok(change.header)
    await reconcile(change)
    await b('/projects/join', { code: (await a(root + '/invites', { recipient: member })).code })
    assert.ok((await pull(before.cursor, b)).board)
  })
})
