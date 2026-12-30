import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { publicPath, internalPath, linkKeys } from '@orbit/contracts'
import { fixture } from './fixture.mjs'
import { login } from './pi-session.mjs'
import { linkMap } from './urls.mjs'
import { migrate } from '../apps/api/src/db.ts'

const keys = {
  project: 'aZJTg_-x',
  resource: '9lBd_0w-',
  task: 'tMV5sp-t',
  file: 'f3B9p9vP',
  folder: 'dX7vf3Ye',
}
const numbers = { project: 12, resource: 18, task: 41, file: 31, folder: 42 }
const lookup = (kind, key) => (keys[kind] === key ? numbers[kind] : undefined)

test('public labels never contain project or business titles, unknown IDs cannot select a record', () => {
  const route = '/12/doc/18?version=47&source=a%2Fb%3F%23'
  const link = publicPath(route, keys)
  assert.equal(link, '/p/' + keys.project + '/doc/' + keys.resource + '?version=47&source=a%2Fb%3F%23')
  assert.deepEqual(linkKeys(link), { project: keys.project, resource: keys.resource })
  assert.equal(internalPath(link), link)
  assert.equal(internalPath(link, lookup), route)
  const wrong = link.replace('aZJT', 'azjt')
  assert.equal(internalPath(wrong, lookup), wrong)
  assert.equal(internalPath('/p/old-name-c/doc/old-title-i'), '/12/doc/18')
  assert.equal(internalPath('/p/c/doc/i'), '/12/doc/18')
  assert.equal(publicPath('/12/board', { project: '中文标题' }), '/p/c/board')
  assert.equal(
    internalPath(publicPath('/2147483647/board?task=2147483647')),
    '/2147483647/board?task=2147483647',
  )
})

test('preserve panel context, pinned editions, search, anchor, thread, admin and legacy bookmarks', () => {
  assert.equal(publicPath('/12/board?task=41', keys), '/p/' + keys.project + '/task/' + keys.task)
  assert.equal(
    publicPath('/12/files?file=31&v=104&page=2', keys),
    '/p/' + keys.project + '/file/' + keys.file + '?v=104&page=2',
  )
  assert.equal(
    internalPath('/p/orbit-c/task/name-15?task=2&%74ask=4&info=1'),
    '/12/board?task=41&info=1',
  )
  for (const route of [
    '/12/board?task=41&profile=3',
    '/12/doc/18?task=41&source=a%2Bb',
    '/12/doc/18#heading',
    '/12/canvas/18?pi=1&fromTask=2',
    '/12/files?file=31&v=104&page=2',
    '/12/files/42?file=31&v=104&line=50',
    '/12/files/recent',
    '/12/files/trash?file=23',
    '/12/settings/agents',
    '/12/settings/pi?piView=calls&model=5',
    '/12/members',
    '/12/pi?thread=4&draft=9',
    '/admin/users/4?q=Lin%20Chen',
    '/login?next=/12/board',
    '/',
  ]) {
    assert.equal(internalPath(publicPath(route, keys), lookup), route)
    assert.equal(internalPath('/#' + route), route)
  }
  for (const word of ['trash', 'recent']) {
    const route = '/1/files/' + Number.parseInt(word, 36)
    assert.equal(internalPath(publicPath(route)), route)
    assert.ok(publicPath(route).endsWith('folder-' + word))
  }
  for (const route of [
    '/p/0/board',
    '/p/foo-z/doc/0',
    '/p/name-zzzzzz/doc/2',
    '/p/name-z/files/missing.css',
    '/api/v1/me',
    '/AGENT.md',
    '/#invite=123abc',
  ]) {
    assert.equal(internalPath(route), route)
  }
})

test('persistent public IDs, same-name projects and membership-bound, typed link resolution', async (t) => {
  const f = await fixture()
  t.after(() => f.cleanup())
  const create = (name) => login(f, { name, password: randomUUID() }, 'register')
  const owner = await create('site_owner'),
    member = await create('team_member')
  const make = async () => (await owner('/projects', { name: '同名空间' })).id
  const p = await make(),
    q = await make()
  const root = '/projects/' + p
  await member('/projects/join', await owner(root + '/invites', {}))
  const { id: task } = await owner(root + '/tasks', { title: '确认入口', key: randomUUID() })
  const { id: folder } = await owner(root + '/files/folders', {
    name: '资料',
    parent: null,
    key: randomUUID(),
  })
  const { resources } = await owner(root + '/board')
  const doc = resources.find((r) => r.kind === 'doc')
  const urls = await linkMap(f)
  const path = (route) => new URL(urls.href('/' + p + route)).pathname
  const board = path('/board'),
    detail = path('/board?task=' + task),
    text = path('/doc/' + doc.id),
    files = path('/files/' + folder)
  const foreign = new URL(urls.href('/' + q + '/board')).pathname
  const request = (read, path, status = 200) =>
    read('/links/resolve?path=' + encodeURIComponent(path), null, status, 'GET')
  assert.notEqual(board, foreign)
  assert.equal((await owner('/me')).projects.find((i) => i.id === p).publicId, board.split('/')[2])
  assert.deepEqual(await request(member, board), { ids: { project: p } })
  assert.deepEqual(await request(member, detail), { ids: { project: p, task } })
  assert.deepEqual(await request(member, text), { ids: { project: p, resource: doc.id } })
  assert.deepEqual(await request(member, files), { ids: { project: p, folder } })
  await request(member, foreign, 404)
  await request(owner, detail.replace(board.split('/')[2], foreign.split('/')[2]), 404)
  await request(owner, text.replace('/doc/', '/canvas/'), 404)
  await request(owner, files.replace('/files/', '/file/'), 404)
  await request(owner, text + '?private=1', 400)
  await request(owner, 'https://orbit.invalid' + text, 400)
  const anonymous = await fetch(f.address + '/api/links/resolve?path=' + encodeURIComponent(detail))
  assert.equal(anonymous.status, 401)
  await migrate(f.db)
  await urls.refresh()
  assert.equal(path('/board?task=' + task), detail)
  assert.equal(path('/doc/' + doc.id), text)
  await f.db.query('UPDATE project_members SET left_at=now() WHERE project=$1 AND uid=$2', [
    p,
    (await member('/me')).user.id,
  ])
  await request(member, detail, 404)
})
