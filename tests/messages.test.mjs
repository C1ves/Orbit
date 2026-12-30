import assert from 'node:assert/strict'
import { test } from 'node:test'
import { randomUUID as key } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import { login } from './pi-session.mjs'
import { mentionNames, roomIdentity } from '@orbit/contracts'

process.env.PI_FORCE_OFF = '1'
const { fixture } = await import('./fixture.mjs')
const ids = (page) => page.items.map((m) => m.id)
const account = async (f, name) => {
  const api = await login(f, { name, password: key() }, 'register')
  const { id, nickname } = (await api('/me')).user
  return Object.assign(api, { id, nickname })
}
async function feed(t, f, user, path = '/messages/events') {
  const controller = new AbortController()
  const response = await fetch(f.address + '/api' + path + '?user=' + user.id + '&inbox=1', {
    headers: { cookie: user.cookie },
    signal: controller.signal,
  })
  assert.equal(response.status, 200)
  assert.match(response.headers.get('content-type'), /text\/event-stream/)
  assert.equal(response.headers.get('cache-control'), 'no-store')
  const packets = []
  const finished = (async () => {
    let buffered = ''
    for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
      const data = (buffered + chunk).split('\n\n')
      buffered = data.pop()
      packets.push(...data)
    }
  })().catch((error) => {
    if (!controller.signal.aborted) throw error
  })
  t.after(async () => {
    controller.abort()
    await finished
  })
  const notices = () => packets.filter((frame) => frame.startsWith('event: inbox'))
  return {
    notices,
    async expect(event = 'inbox') {
      const frame = 'event: ' + event + '\ndata: {}'
      for (let n = 0; n < 120 && !notices().includes(frame); n++) await wait(25)
      assert.ok(notices().includes(frame), event + ' event not delivered')
      assert.ok(notices().every((notice) => /^event: inbox(?:-scope)?\ndata: \{\}$/.test(notice)))
    },
    async drain() {
      await wait(100)
      packets.length = 0
    },
  }
}

test('mentions use complete account handles', () => {
  assert.deepEqual(mentionNames('给 @Rin_3，@rin_3。联系 name@domain.com 和 @@abc @a @1bc @user_01好'), [
    'rin_3',
    'user_01',
  ])
  assert.deepEqual(mentionNames('@' + 'a'.repeat(25)), [])
})

test('project discussion uses live memberships and personal read positions', async (t) => {
  const f = await fixture()
  t.after(() => f.cleanup())
  const owner = await account(f, 'northwind'),
    peer = await account(f, 'lan_xia'),
    other = await account(f, 'leaf_beta')
  const name = '飞鸟观测组'
  const project = (await owner('/projects', { name })).id
  const foreign = (await other('/projects', { name: '非公开项目' })).id
  const base = '/projects/' + project,
    room = base + '/messages',
    outsider = '/projects/' + foreign
  const join = async (who) => who('/projects/join', { code: (await owner(base + '/invites', {})).code })
  const summary = async (api) => (await api('/messages')).items.find((item) => item.project === project)
  const send = (body, rest = {}) => owner(room, { body, key: key(), ...rest })
  const amend = (m, body, status = 200, by = owner) =>
    by(room + '/' + m.id, { version: m.version, body }, status, 'PATCH')
  const withdraw = (m, status = 200, by = owner) =>
    by(room + '/' + m.id, { version: m.version }, status, 'DELETE')
  const read = (api, id, status = 200) => api(room + '/read', { through: id }, status)
  const leave = async (who) => {
    const { target, tasks, projectVersion } = await who(base + '/members/' + who.id + '/handoff')
    await who(base + '/leave', {
      version: target.version,
      projectVersion,
      tasks: tasks.map(({ id, version }) => ({ id, version })),
    })
  }
  const doc = (await owner(base + '/board')).resources.find((r) => r.kind === 'doc')
  const ref = { kind: 'doc', id: doc.id }
  const initial = await send('历史记录 @lan_xia')
  await join(peer)
  const oldAccess = roomIdentity(peer.id, (await peer('/me')).projects[0])
  const alien = await other(outsider + '/messages', { key: key(), body: '本项目限定' })
  await t.test('a new member can read earlier history without a backlog of notifications', async () => {
    assert.deepEqual(ids(await peer(room)), [initial.id])
    assert.equal((await summary(peer)).readThrough, initial.id)
    assert.equal((await summary(peer)).unread, 0)
    assert.deepEqual(ids(await peer('/messages/mentions')), [])
    assert.equal((await summary(owner)).unread, 0)
    assert.equal(await summary(other), undefined)
    await other(room, null, 404)
    await other(room, { key: key(), body: '无权发送' }, 404)
    await other(base + '/events', null, 404)
    await other(room + '/read', { through: initial.id }, 404)
  })

  await t.test(
    'body validation, inaccessible references, strict pagination and cross-project reply ids',
    async () => {
      const foreignDoc = (await other(outsider + '/board')).resources.find((r) => r.kind === 'doc')
      for (const payload of [
        { body: '  \r\n\t' },
        { body: '\0' },
        { body: '\ud800' },
        { body: 'x'.repeat(4001) },
        { author: peer.id },
        { mentions: [other.id] },
        { refs: [ref, ref] },
        { refs: [{ ...ref, name: '改名' }] },
        { refs: Array(9).fill(ref) },
        { refs: [{ kind: 'doc', id: foreignDoc.id }] },
        { refs: [{ kind: 'file', id: -1 }] },
      ])
        await owner(room, { key: key(), body: 'hello', ...payload }, 400)
      await owner(room, { key: key(), body: 'reply', reply: alien.id }, 404)
      await amend(alien, '修改', 404)
      await read(peer, alien.id, 404)
      await owner(room + '?around=' + alien.id, null, 404)
      for (const q of [
        'before=0',
        'after=-1',
        'limit=81',
        'around=1&after=1',
        'since=1&from=1',
        'tail=1',
        'from=5',
        'since=1&from=4&to=2',
        'since=-1',
        'limit=2&extra=1',
      ])
        await peer(room + '?' + q, null, 400)
      await peer('/messages/mentions?before=0', null, 400)
    },
  )
  const msg = {
    key: key(),
    body: '  请看 @Lan_Xia @lan_xia，@northwind @leaf_beta\r\n附件。 ',
    refs: [ref],
  }
  const [first, repeated] = await Promise.all([owner(room, msg), owner(room, msg)])
  await t.test(
    'retry deduplication and per-member unread counts include only accessible mentions',
    async () => {
      assert.equal(first.id, repeated.id)
      assert.deepEqual(first.mentions, [peer.id])
      assert.equal(first.body, msg.body.trim().replace('\r\n', '\n'))
      assert.equal(first.refs[0].name, doc.name)
      await owner(room, { ...msg, body: '不同请求' }, 409)
      const row = await summary(peer)
      assert.equal(row.unread, 1)
      assert.equal(row.mentions, 1)
      assert.equal(row.latestMention, first.id)
      assert.equal(row.last.author, owner.nickname)
      assert.deepEqual(ids(await peer('/messages/mentions')), [first.id])
      assert.deepEqual(ids(await other('/messages/mentions')), [])
      assert.deepEqual(ids(await owner('/messages/mentions')), [])
      assert.equal((await peer(room + '?unread=1')).firstUnread, first.id)
      await amend(first, '无权修改', 403, peer)
      await withdraw(first, 403, peer)
    },
  )

  const reply = await peer(room, { body: '建议周二看。', key: key(), reply: first.id })
  await t.test(
    'edits and recalls also replace reply excerpts and remove stale @ notices on retry',
    async () => {
      const before = await peer(room)
      const delta = (s, from = first.id) =>
        peer(room + '?since=' + s.revision + '&from=' + from + '&to=' + reply.id + '&tail=1')
      const edited = await amend(first, '改到周四')
      assert.ok(edited.edited)
      assert.equal(edited.version, 2)
      assert.equal((await owner(room, msg)).body, edited.body)
      await amend(first, '过期修改', 409)
      const changes = await delta(before)
      assert.deepEqual(ids(changes), [first.id, reply.id])
      assert.equal(changes.items[1].reply.body, edited.body)
      assert.deepEqual(ids(await delta(before, reply.id)), [reply.id])
      assert.deepEqual(ids(await peer('/messages/mentions')), [])
      assert.equal((await summary(peer)).mentions, 0)
      await withdraw(first, 409)
      const removed = await withdraw(edited)
      assert.deepEqual(await withdraw(edited), removed)
      assert.equal(removed.body, '')
      assert.equal((await owner(room, msg)).withdrawn, true)
      await amend(removed, '已撤回', 409)
      await peer(room, { body: '不能引用已撤回消息', key: key(), reply: first.id }, 404)
      const updated = await delta(changes)
      assert.equal(updated.items[1].reply.withdrawn, true)
      assert.equal(updated.items[1].reply.body, '')
      assert.deepEqual(updated.items[0].refs, [])
      assert.equal(updated.unread, 0)
      assert.equal((await summary(owner)).unread, 1)
      assert.deepEqual(ids(await delta(updated)), [])
    },
  )
  const attached = await send('', { refs: [ref] })
  const time = await send('周四见 @lan_xia')
  await t.test(
    'history is chronological, anchored windows and monotone read positions agree',
    async () => {
      assert.equal(attached.body, '')
      assert.deepEqual(ids(await peer(room + '?before=' + attached.id + '&limit=2')), [
        first.id,
        reply.id,
      ])
      assert.deepEqual(ids(await peer(room + '?after=' + reply.id + '&limit=1')), [attached.id])
      const focus = await peer(room + '?around=' + reply.id + '&limit=3')
      assert.deepEqual(ids(focus), [first.id, reply.id, attached.id])
      assert.ok(focus.hasOlder && focus.hasNewer)
      assert.ok((await peer(room + '?since=9999999999999999999&from=1&to=1')).reset)
      assert.deepEqual(await read(peer, attached.id), { readThrough: attached.id })
      assert.deepEqual(await read(peer, initial.id), { readThrough: attached.id })
      assert.equal((await summary(peer)).unread, 1)
      assert.equal((await peer('/messages/mentions')).items[0].read, false)
      await Promise.all([read(peer, attached.id), read(peer, time.id)])
      assert.equal((await summary(peer)).readThrough, time.id)
      assert.equal((await peer('/messages/mentions')).items[0].read, true)
      assert.equal((await summary(peer)).unread, 0)
    },
  )

  await t.test(
    'project and home streams invalidate only authorized recipients, even in another project',
    async (st) => {
      const second = (await peer('/projects', { name: '另一个项目' })).id
      const member = await feed(st, f, peer)
      const combined = await feed(st, f, peer, '/projects/' + second + '/events')
      const outsiderFeed = await feed(st, f, other)
      const author = await feed(st, f, owner)
      const channels = [member, combined, author, outsiderFeed]
      const drain = () => Promise.all(channels.map((stream) => stream.drain()))
      await drain()
      const late = await send('不该进入事件流的正文')
      await Promise.all([member.expect(), combined.expect(), author.expect()])
      assert.deepEqual(outsiderFeed.notices(), [])
      await drain()
      await read(peer, late.id)
      await Promise.all([member.expect(), combined.expect()])
      assert.deepEqual(author.notices(), [])
      await drain()
      await leave(peer)
      await Promise.all([member.expect('inbox-scope'), combined.expect('inbox-scope')])
      await drain()
      await send('不应投递给已退出成员 @lan_xia')
      await author.expect()
      await wait(100)
      for (const ch of [member, combined, outsiderFeed]) assert.deepEqual(ch.notices(), [])
      await peer(room, null, 404)
      assert.ok(!JSON.stringify(await peer('/messages')).includes(name))
      assert.deepEqual(ids(await peer('/messages/mentions')), [])
      await join(peer)
      assert.equal((await summary(peer)).unread, 0)
      const oldWrite = await f.inject({
        url: '/api' + room,
        method: 'POST',
        payload: { key: key(), body: '旧授权' },
        headers: {
          cookie: peer.cookie,
          origin: f.address,
          'x-orbit': '1',
          'x-orbit-membership': oldAccess,
        },
      })
      assert.equal(oldWrite.statusCode, 409)
    },
  )

  await t.test('mention paging and full rebase after a large offline gap', async () => {
    const before = await peer(room)
    await f.db.query(
      "INSERT INTO space_messages(project,author,body,mentions) SELECT $1,$2,'段落 '||i,ARRAY[$3::int] FROM generate_series(1,109) AS t(i)",
      [project, owner.id, peer.id],
    )
    const after = await peer(
      room + '?since=' + before.revision + '&from=' + initial.id + '&to=' + before.latest + '&tail=1',
    )
    assert.equal(after.reset, true)
    assert.equal(after.unread, 109)
    const first = await peer('/messages/mentions')
    const second = await peer('/messages/mentions?before=' + first.items.at(-1).id)
    const last = await peer('/messages/mentions?before=' + second.items.at(-1).id)
    assert.equal(first.items.length, 40)
    assert.ok(first.more && second.more && !last.more)
    const all = [...ids(first), ...ids(second), ...ids(last)]
    assert.equal(new Set(all).size, 110)
    assert.deepEqual(
      all,
      [...all].sort((a, b) => b - a),
    )
    const start = await peer(room + '?unread=1')
    assert.ok(start.hasNewer)
    assert.ok(ids(start).includes(after.firstUnread))
    assert.ok((await peer(room)).hasOlder)
  })
  await t.test(
    'archived rooms allow reads, trash hides everything, restoration and purge preserve the project boundary',
    async () => {
      await owner(base + '/archive', { version: 1 })
      const row = await summary(peer)
      assert.equal(row.archived, true)
      await read(peer, row.latest)
      await peer(room, { body: '已归档', key: key() }, 409)
      await amend(time, '已归档', 409)
      await withdraw(time, 409)
      await owner(base + '/restore', { version: 2 })
      const bin = '/project-trash/' + project
      await owner(base + '/trash', { name, version: 3 })
      for (const api of [owner, peer]) {
        assert.equal(await summary(api), undefined)
        assert.deepEqual(ids(await api('/messages/mentions')), [])
        await api(room, null, 404)
        await read(api, time.id, 404)
        await api(room, { key: key(), body: '回收站' }, 404)
      }
      await owner(bin + '/restore', { version: 4 })
      assert.equal((await summary(peer)).readThrough, row.latest)
      assert.equal((await peer(room)).latest, row.latest)
      await owner(base + '/trash', { name, version: 5 })
      await owner(bin + '/purge', { name, version: 6 })
      for (const table of ['space_messages', 'space_receipts']) {
        const res = await f.db.query('SELECT 1 FROM ' + table + ' WHERE project=$1', [project])
        assert.equal(res.rowCount, 0)
      }
      assert.deepEqual(ids(await other(outsider + '/messages')), [alien.id])
    },
  )
})
