import assert from 'node:assert/strict'
import { randomUUID as key } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { applyPull } from '@orbit/contracts'
import { client } from './agent-client.mjs'
import { login } from './pi-session.mjs'

process.env.PI_FORCE_OFF = '1'
const { fixture } = await import('./fixture.mjs')

test('project discussion to task', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'orbit-discussion-task-'))
  process.env.ORBIT_UPLOADS = dir
  const f = await fixture()
  t.after(async () => {
    await f.cleanup()
    await rm(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 })
  })
  const register = (name) => login(f, { name, password: key() }, 'register')
  const owner = await register('owner')
  const member = await register('bravo')
  const guest = await register('guest')
  const name = '图书共享计划'
  const root = '/projects/' + (await owner('/projects', { name })).id
  const other = '/projects/' + (await owner('/projects', { name: '封闭小组' })).id
  await member('/projects/join', { code: (await owner(root + '/invites', {})).code })
  const author = (await member('/me')).user.id
  const ownerId = (await owner('/me')).user.id
  const tasks = root + '/tasks'
  const room = root + '/messages'
  const board = () => owner(root + '/board')
  const post = (body, refs = []) => member(room, { key: key(), body, refs })
  const withdraw = ({ id, version }) => member(room + '/' + id, { version }, 200, 'DELETE')
  const confirmation = ({ id, version }, title = '核对本周借阅记录') => ({
    key: key(),
    title,
    description: '周三前更新借阅表。',
    discussion: { id, version },
  })
  const source = async ({ id }) => (await owner(room + '?around=' + id)).items.find((m) => m.id === id)
  const upload = async (text, options = {}) => {
    const body = new FormData()
    body.set('file', new Blob([text]), '借阅原始数据.tar.gz')
    const response = await fetch(
      f.address + '/api' + root + '/files/upload?' + new URLSearchParams({ key: key(), ...options }),
      { method: 'POST', headers: { origin: f.address, cookie: owner.cookie, 'x-orbit': '1' }, body },
    )
    assert.equal(response.status, 200)
    return response.json()
  }
  const doc = (await board()).resources.find((r) => r.kind === 'doc')
  const earlier = await member(tasks, { key: key(), title: '索要借阅名单' })
  const file = await upload('first')
  const refs = [
    { kind: 'doc', id: doc.id },
    { kind: 'file', id: file.id },
    { kind: 'task', id: earlier.id },
  ]
  const message = await post('仅讨论中可见的原文，含待删内容。', refs)
  const confirmed = confirmation(message)
  await t.test('requires explicit fields, one source and the current project membership', async () => {
    assert.equal(message.task, null)
    await owner(tasks, { key: key(), discussion: confirmed.discussion }, 400)
    await owner(tasks, { ...confirmed, discussion: { id: message.id } }, 400)
    await owner(tasks, { ...confirmed, message: message.id }, 400)
    await owner(tasks, { ...confirmed, link: { resource: doc.id, source: key() } }, 400)
    await owner(tasks, { ...confirmed, refs }, 400)
    await owner(tasks, { ...confirmed, discussion: { ...confirmed.discussion, refs } }, 400)
    await member(tasks, { ...confirmed, assignee: ownerId }, 403)
    await guest(tasks, confirmed, 404)
    const wrongProject = await owner(other + '/tasks', confirmed, 404)
    assert.doesNotMatch(JSON.stringify(wrongProject), /原文|借阅|索要/)
    assert.deepEqual((await owner(other + '/board')).tasks, [])
    assert.equal((await board()).tasks.length, 1)
    assert.equal((await source(message)).task, null)
  })
  await t.test('withdrawal, edits and unavailable references block a stale confirmation', async () => {
    const m = await post('先等等')
    const newer = await member(
      room + '/' + m.id,
      { version: m.version, body: '改主意了', refs },
      200,
      'PATCH',
    )
    await owner(tasks, confirmation(m), 409)
    await withdraw(newer)
    await owner(tasks, confirmation(newer), 409)
    const removed = await owner(tasks, { title: '临时事项', key: key() })
    const old = await post('', [{ kind: 'task', id: removed.id }])
    await owner(tasks + '/' + removed.id, { version: 1 }, 200, 'DELETE')
    await owner(tasks, confirmation(old), 409)
    const batch = (action) => owner(root + '/files/batch', { key: key(), action, ids: [file.id] })
    await batch('trash')
    await owner(tasks, confirmed, 409)
    assert.equal((await source(message)).refs[1].name, null)
    assert.equal((await source(message)).task, null)
    assert.equal((await board()).tasks.length, 1)
    assert.deepEqual((await owner(root + '/files')).links, [])
    await batch('restore')
  })
  let created
  await t.test(
    'concurrent confirmations link one task, one creation event and one file revision',
    async () => {
      const before = await owner(root + '/sync')
      const { revision } = await member(room)
      const alternate = confirmation(message, '另一成员提交的标题')
      const [a, b] = await Promise.all([owner(tasks, confirmed), member(tasks, alternate)])
      assert.equal(a.id, b.id)
      assert.equal([a, b].filter((r) => r.reused).length, 1)
      assert.deepEqual(await owner(tasks, confirmed), a)
      assert.deepEqual(await member(tasks, alternate), b)
      await owner(tasks, { ...confirmed, title: '不能覆盖已确认内容' }, 409)
      const delta = await owner(root + '/sync?cursor=' + before.cursor)
      assert.equal(delta.base, before.cursor)
      const current = applyPull(before, delta)
      assert.deepEqual(current.board, await board())
      assert.deepEqual(current.files, await owner(root + '/files'))
      assert.equal(current.board.tasks.length, 2)
      created = current.board.tasks.find((task) => task.id === a.id)
      assert.equal(created.title, a.reused ? alternate.title : confirmed.title)
      assert.equal(created.description, confirmed.description)
      assert.deepEqual(created.origin, {
        uid: author,
        label: '项目交流',
        discussion: message.id,
        references: [refs[0], refs[2]],
      })
      const events = (await member(tasks + '/' + created.id)).events
      assert.deepEqual(
        events.map((e) => e.action),
        ['create'],
      )
      assert.equal(events[0].actor, a.reused ? author : ownerId)
      const { links } = current.files
      assert.equal(links.length, 1)
      assert.equal(links[0].task, created.id)
      assert.equal(links[0].author, events[0].actor)
      assert.equal(links[0].file, file.id)
      assert.equal(links[0].sourceVersion, file.version)
      const change = await member(
        room + '?since=' + revision + '&from=' + message.id + '&to=' + message.id,
      )
      assert.equal(change.items.length, 1)
      assert.deepEqual(change.items[0].task, { id: created.id, num: created.num, title: created.title })
    },
  )
  await t.test('Agent grants expose approved task content and only permitted attachments', async () => {
    const path = '/tasks/' + created.id + '/context'
    const issue = async (name, extras) => {
      const agent = client(f, (await owner(root + '/agents', { name, preset: 'work', extras })).token)
      await agent.init()
      return agent
    }
    const limited = await issue('任务助手', [])
    const context = await limited(path)
    assert.equal(context.task.description, confirmed.description)
    assert.deepEqual(context.files, [])
    assert.deepEqual(context.resources, [])
    assert.doesNotMatch(JSON.stringify(context), /借阅原始数据|讨论中可见|项目交流|discussion/)
    await limited('/tasks', { title: confirmed.title, discussion: confirmed.discussion }, 400)
    await upload('second', { mode: 'update', target: file.id, base: file.version })
    const reader = await issue('资料助手', ['files:read'])
    const [attachment] = (await reader(path)).files
    assert.notEqual(attachment.currentVersion, file.version)
    assert.equal(attachment.sourceVersion, file.version)
    assert.equal(attachment.versionId, file.version)
  })
  await t.test('edits and withdrawals do not rewrite confirmed task text or associations', async () => {
    const edited = await member(
      room + '/' + message.id,
      { version: message.version, body: '新的讨论', refs: [] },
      200,
      'PATCH',
    )
    assert.equal(edited.task.id, created.id)
    assert.deepEqual(await owner(tasks, confirmation(edited)), { id: created.id, reused: true })
    await withdraw(edited)
    await owner(tasks, confirmation(edited), 409)
    const summary = await member(tasks + '/' + created.id + '/summary')
    assert.deepEqual(summary.tasks, [created])
    assert.equal((await member(root + '/files')).links[0].sourceVersion, file.version)
  })
  await t.test(
    'a deleted conversion needs a fresh confirmation before creating a replacement',
    async () => {
      const m = await post('', [refs[1]])
      const input = confirmation(m, '整理附件')
      const { id } = await owner(tasks, input)
      await owner(tasks + '/' + id, { version: 1 }, 200, 'DELETE')
      assert.equal((await source(m)).task, null)
      await owner(tasks, input, 409)
      assert.ok((await board()).tasks.every((row) => row.origin?.discussion !== m.id))
      const replacement = await member(tasks, confirmation(m, '核对附件'))
      assert.notEqual(replacement.id, id)
      await owner(tasks, input, 409)
      assert.equal((await source(m)).task.id, replacement.id)
    },
  )
  await t.test(
    'archived projects, removed members and trashed projects cannot confirm or replay',
    async () => {
      const fresh = confirmation(await post('即将归档'))
      await owner(root + '/archive', { version: 1 })
      await owner(tasks, fresh, 409)
      await owner(root + '/restore', { version: 2 })
      const route = root + '/members/' + author
      const plan = await owner(route + '/handoff')
      await owner(route + '/remove', {
        version: plan.target.version,
        projectVersion: plan.projectVersion,
        tasks: [],
      })
      await member(tasks, fresh, 404)
      await member(tasks + '/' + created.id + '/summary', undefined, 404)
      await owner(root + '/trash', { name, version: 3 })
      await owner(tasks, fresh, 404)
      await owner(tasks + '/' + created.id + '/summary', undefined, 404)
    },
  )
})
