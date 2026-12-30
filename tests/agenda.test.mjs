import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID as key } from 'node:crypto'
import { login } from './pi-session.mjs'

process.env.PI_FORCE_OFF = '1'
const { fixture } = await import('./fixture.mjs')

test('the personal overview shows assigned, actionable tasks only, across current projects', async (t) => {
  const f = await fixture()
  t.after(() => f.cleanup())
  const owner = await login(f, { name: 'agenda_owner', password: key() }, 'register')
  const member = await login(f, { name: 'agenda_member', password: key() }, 'register')
  const uid = (await member('/me')).user.id
  const project = (await owner('/projects', { name: '共享空间' })).id
  const base = '/projects/' + project
  const join = async () => member('/projects/join', { code: (await owner(base + '/invites', {})).code })
  await join()
  const work = (title, due = null, assignee = uid) =>
    owner(base + '/tasks', { key: key(), title, due, assignee })
  const late = await work('整理工作坊录音', '2024-09-12')
  const next = await work('下周分享', '2030-05-20')
  const any = await work('查资料')
  const underReview = await work('等验收')
  await work('还未分配', null, null)
  await f.db.query("UPDATE tasks SET state='review' WHERE id=$1", [underReview.id])
  const queue = '/me/agenda'
  const ids = async () => (await member(queue)).items.map((row) => row.id)
  assert.deepEqual(await owner(queue), { items: [], total: 0 })
  assert.deepEqual(await ids(), [late.id, next.id, any.id])
  assert.ok(!JSON.stringify(await member('/me')).includes('查资料'))
  const [first] = (await member(queue)).items
  assert.equal(first.due, '2024-09-12')
  assert.equal(first.publicId, (await member('/me')).projects[0].publicId)
  await member(queue + '?uid=1', null, 400)
  await member(queue + '?offset=-1', null, 400)
  await owner(base + '/archive', { version: 1 })
  assert.deepEqual(await ids(), [])
  await owner(base + '/restore', { version: 2 })
  const second = (await member('/projects', { name: '我的共享资料' })).id
  await f.db.query(
    "INSERT INTO tasks(project,num,title,assignee) SELECT $1,i,'准备 '||i,$2 FROM generate_series(1,47) AS work(i)",
    [second, uid],
  )
  await member(queue + '?state=done', undefined, 400)
  await member(queue + '?q=' + 'a'.repeat(121), undefined, 400)
  await member(queue + '?q=%00', undefined, 400)
  assert.equal((await member(queue + '?q=%25')).total, 0, 'literal percent search')
  assert.equal((await member(queue + '?q=' + encodeURIComponent('我的共享'))).total, 47)
  await f.db.query("UPDATE tasks SET state='doing' WHERE project=$1 AND num IN (5,17)", [second])
  const doing = await member(queue + '?q=' + encodeURIComponent('准备') + '&state=doing')
  assert.deepEqual(
    doing.items.map((i) => i.num),
    [17, 5],
  )
  assert.equal((await member(queue + '?q=%2317')).items[0].id, doing.items[0].id)
  assert.equal((await member(queue + '?state=todo&offset=40')).items.length, 8)
  const page1 = await member(queue),
    page2 = await member(queue + '?offset=40')
  assert.equal(page1.total, 50)
  assert.equal(page1.items.length, 40)
  assert.equal(page2.items.length, 10)
  assert.equal(new Set([...page1.items, ...page2.items].map((task) => task.id)).size, 50)
  const { target, tasks, projectVersion } = await owner(base + '/members/' + uid + '/handoff')
  await owner(base + '/members/' + uid + '/remove', {
    version: target.version,
    projectVersion,
    tasks: tasks.map(({ id, version }) => ({ id, version })),
    recipient: (await owner('/me')).user.id,
  })
  const final = await member(queue)
  assert.equal(final.total, 47)
  assert.ok(final.items.every((t) => t.project === second))
  assert.ok(!JSON.stringify(final).includes(first.publicId))
})
