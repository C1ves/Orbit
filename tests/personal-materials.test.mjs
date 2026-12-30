import assert from 'node:assert/strict'
import { randomUUID as key } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { login } from './pi-session.mjs'

test('personal material summaries only contain current, accessible resources and live files', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'orbit-materials-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  process.env.ORBIT_UPLOADS = dir
  process.env.PI_FORCE_OFF = '1'
  const { fixture } = await import('./fixture.mjs')
  const f = await fixture()
  t.after(() => f.cleanup())
  const member = await login(f, { name: 'reader', password: key() }, 'register')
  const owner = await login(f, { name: 'editor', password: key() }, 'register')
  const account = (await member('/me')).user
  const project = (await owner('/projects', { name: '读书小组' })).id
  const root = '/projects/' + project
  const secret = '/projects/' + (await owner('/projects', { name: '读书小组' })).id
  const create = (name, kind = 'doc', base = root) =>
    owner(base + '/resources', { key: key(), name, kind })
  await create('不应出现在其他人的最近资料里', 'doc', secret)
  const list = '/me/materials'
  const names = async () => (await member(list)).items.map((r) => r.title)
  await member('/projects/join', await owner(root + '/invites', {}))
  assert.deepEqual(await names(), [], 'untouched default templates are not recent edits')
  await member(list + '?uid=' + account.id, undefined, 400)
  await member(list + '?view=other', undefined, 400)
  const doc = await create('技术提案')
  await create('设计流程', 'canvas')
  const folder = await owner(root + '/files/folders', { key: key(), name: '资料整理' })
  const body = new FormData()
  body.set('file', new Blob(['原始资料']), '实验数据.dat')
  const response = await fetch(
    f.address + '/api' + root + '/files/upload?key=' + key() + '&parent=' + folder.id,
    {
      method: 'POST',
      headers: { 'x-orbit': '1', cookie: owner.cookie, origin: f.address },
      body,
    },
  )
  assert.equal(response.status, 200)
  const file = await response.json()
  const rows = await member(list)
  assert.deepEqual(
    rows.items.map((r) => r.kind),
    ['file', 'canvas', 'doc'],
  )
  assert.deepEqual(await names(), ['实验数据.dat', '设计流程', '技术提案'])
  assert.ok(rows.items.every((r) => r.project === project && !Number.isNaN(Date.parse(r.updated))))
  assert.equal(rows.items[0].id, file.id)
  assert.equal(rows.more, false)
  assert.ok(!JSON.stringify(await member('/me')).includes('实验数据.dat'))
  await owner(root + '/resources/' + doc.id, { name: '技术方案' }, 200, 'PATCH')
  assert.deepEqual(await names(), ['技术方案', '实验数据.dat', '设计流程'])
  const trash = (action) => owner(root + '/files/batch', { key: key(), action, ids: [folder.id] })
  await trash('trash')
  assert.deepEqual(await names(), ['技术方案', '设计流程'])
  await trash('restore')
  assert.ok((await names()).includes('实验数据.dat'))
  await owner(root + '/archive', { version: 1 })
  assert.deepEqual(await names(), [])
  await owner(root + '/restore', { version: 2 })
  await f.db.query(
    "INSERT INTO resources(project,name,kind,snapshot) SELECT $1,'笔记 '||i,'doc',decode('0000','hex') FROM generate_series(1,70) s(i)",
    [project],
  )
  const all = await member(list)
  const brief = await member(list + '?view=brief')
  assert.equal(all.more, true)
  assert.equal(brief.more, true)
  assert.equal(all.items.length, 60)
  assert.equal(brief.items.length, 4)
  assert.deepEqual(brief.items, all.items.slice(0, 4))
  assert.equal(new Set(all.items.map((r) => r.kind + r.id)).size, 60)
  await owner(root + '/trash', { version: 3, name: '读书小组' })
  assert.deepEqual(await names(), [])
  await owner('/project-trash/' + project + '/restore', { version: 4 })
  assert.equal((await names()).length, 60)
  const handoff = root + '/members/' + account.id
  const { target, projectVersion } = await owner(handoff + '/handoff')
  await owner(handoff + '/remove', {
    version: target.version,
    projectVersion,
    tasks: [],
    recipient: (await owner('/me')).user.id,
  })
  assert.deepEqual(await names(), [])
  assert.deepEqual(await member(list + '?view=brief'), { items: [], more: false })
})
