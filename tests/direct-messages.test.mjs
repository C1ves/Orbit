import assert from 'node:assert/strict'
import { randomUUID as key } from 'node:crypto'
import { test } from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import { createCanvas } from '@napi-rs/canvas'
import { transaction } from '../apps/api/src/db.ts'
import { login } from './pi-session.mjs'

process.env.PI_FORCE_OFF = '1'
const { fixture } = await import('./fixture.mjs')
const empty = { friends: [], incoming: [], outgoing: [], blocked: [] }
const ids = (items) => items.map((v) => v.id)
const contacts = (rows) => rows.map((v) => v.peer.id)
const book = (api) => api('/friends')
const dialog = (peer) => '/direct/' + peer.id
const summary = async (api, peer) => (await api('/direct')).items.find((v) => v.peer.id === peer.id)
const send = (api, peer, body, uuid = key(), status = 200) =>
  api(dialog(peer), { key: uuid, body }, status)
const revise = (api, peer, m, body, status = 200) =>
  api(dialog(peer) + '/' + m.id, { body, version: m.version }, status, 'PATCH')
const withdraw = (api, peer, m, status = 200) =>
  api(dialog(peer) + '/' + m.id + '/withdraw', { version: m.version }, status)
const mark = (api, peer, through, status = 200) => api(dialog(peer) + '/read', { through }, status)
const request = (api, name, status = 200) => api('/friends/requests', { name }, status)
const handle = (api, id, action, status = 200) =>
  api('/friends/requests/' + id + '/' + action, {}, status)
const change = (api, peer, action, status = 200) => api('/friends/' + peer.id + '/' + action, {}, status)

async function account(f, name) {
  const credentials = { name, password: key() }
  const session = async (op) => {
    const api = await login(f, credentials, op)
    const { user } = await api('/me')
    return Object.assign(api, { id: user.id, handle: name, otherSession: () => session('login') })
  }
  return session('register')
}
async function invite(a, b) {
  assert.deepEqual(await request(a, b.handle.toUpperCase()), { ok: true })
  const incoming = (await book(b)).incoming.find((r) => r.peer.id === a.id)
  const outgoing = (await book(a)).outgoing.find((r) => r.peer.id === b.id)
  assert.ok(incoming.id > 0 && incoming.id === outgoing.id)
  assert.ok(Date.parse(incoming.created) > 0 && incoming.created === outgoing.created)
  return incoming.id
}
async function connect(a, b) {
  assert.deepEqual(await handle(b, await invite(a, b), 'accept'), { ok: true })
}
async function hidden(a, b, m) {
  assert.equal(await summary(a, b), undefined)
  await a(dialog(b), null, 404)
  await send(a, b, '不可发送', key(), 404)
  if (m) {
    await mark(a, b, m.id, 404)
    await revise(a, b, m, '不可编辑', 404)
    await withdraw(a, b, m, 404)
  }
}
async function stream(t, f, user, path = '/messages/events') {
  const controller = new AbortController()
  const response = await fetch(f.address + '/api' + path + '?user=' + user.id + '&inbox=1', {
    headers: { cookie: user.cookie },
    signal: controller.signal,
  })
  assert.equal(response.status, 200)
  const events = []
  const reading = (async () => {
    let buffered = ''
    for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
      const packets = (buffered + chunk).split('\n\n')
      buffered = packets.pop()
      for (const value of packets) {
        if (/^event: (?:friends|social)/.test(value))
          events.push(/^event: (friends|social)\ndata: \{\}$/.exec(value)?.[1] ?? 'unexpected payload')
      }
    }
  })().catch((error) => {
    if (!controller.signal.aborted) throw error
  })
  t.after(async () => {
    controller.abort()
    await reading
  })
  return events
}
async function expectOnly(channels, name, targets) {
  for (let i = 0; i < 120 && targets.some((key) => !channels[key].includes(name)); i++) await wait(25)
  await wait(75)
  for (const [k, events] of Object.entries(channels)) {
    if (targets.includes(k))
      assert.ok(events.length && events.every((e) => e === name), k + ' expected only ' + name)
    else assert.deepEqual(events, [], 'Unrelated event delivered to ' + k)
    events.length = 0
  }
}

test('friendship gates private conversations, independently of projects and platform roles', async (t) => {
  const f = await fixture()
  t.after(() => f.cleanup())
  const a = await account(f, 'alice_dm')
  const b = await account(f, 'bravo_dm')
  const c = await account(f, 'charlie_dm')
  const admin = await account(f, 'manager_dm')
  await f.db.query('UPDATE users SET admin=true WHERE id=$1', [admin.id])
  assert.ok((await admin('/me')).admin)
  const title = '共同排练'
  const p = (await a('/projects', { name: title })).id
  const project = '/projects/' + p
  await c('/projects/join', await a(project + '/invites', {}))
  await b('/projects', { name: '不共享的项目' })
  const profile = '/profiles/' + b.id
  const image = createCanvas(256, 256).toBuffer('image/png').toString('base64')
  const details = await b(
    '/account/profile',
    {
      nickname: 'Bravo',
      signature: '我的私人简介',
      avatar: image,
      profileVersion: (await b('/me')).user.profileVersion,
    },
    200,
    'PATCH',
  )
  const avatar = () =>
    f.inject({
      url: '/api' + profile + '/avatar?v=' + details.profileVersion,
      headers: { cookie: a.cookie },
    })
  const missing = await request(a, 'unknown_user', 404)
  await t.test(
    'exact handles, no stranger lookup or direct access for teammates, admins and agents',
    async () => {
      assert.deepEqual(await book(a), empty)
      await hidden(a, c)
      await hidden(admin, b)
      await hidden(b, b)
      await a(profile, null, 404)
      await admin(profile, null, 404)
      assert.equal((await avatar()).statusCode, 404)
      await request(a, 'alice_dm', 400)
      await request(a, 'bravo_*', 400)
      assert.deepEqual(await request(a, 'bravo', 404), missing)
      await a('/friends/requests', { name: b.handle, admin: true }, 400)
      await change(a, b, 'block', 404)
      await change(a, b, 'remove', 404)
      const { token } = await a(project + '/agents', { name: '自动化助手', preset: 'full', days: 1 })
      for (const path of ['/friends', '/direct', dialog(b)]) {
        const url = '/api' + path
        assert.equal((await f.inject({ url })).statusCode, 401)
        const response = await f.inject({ url, headers: { authorization: 'Bearer ' + token } })
        assert.equal(response.statusCode, 401)
        assert.equal(response.headers['cache-control'], 'no-store')
        assert.ok(!response.body.includes(b.handle))
      }
    },
  )
  await t.test('pre-upgrade account names work for login and exact friend requests', async () => {
    const existing = async (name, handle) => {
      const password = key()
      await login(f, { name, password }, 'register')
      const {
        rows: [{ id }],
      } = await f.db.query('UPDATE users SET name=$2,nickname=NULL WHERE name=$1 RETURNING id', [
        name,
        handle,
      ])
      return Object.assign(await login(f, { name: handle, password }), { id, handle })
    }
    const left = await existing('before_left', '林夏')
    const right = await existing('before_right', '7.Yi-甲')
    await request(right, '林', 404)
    await request(right, '林_', 404)
    await request(right, '林%', 400)
    await request(right, '林'.repeat(25), 400)
    await handle(left, await invite(right, left), 'decline')
    await connect(left, right)
    assert.equal((await summary(left, right)).peer.name, right.handle)
    assert.equal((await summary(right, left)).peer.name, left.handle)
  })
  await t.test(
    'only the recipient accepts or declines, cancellation and blocking invalidate the precise request',
    async () => {
      const first = await invite(a, b)
      const card = (await book(a)).outgoing[0].peer
      assert.deepEqual(card, {
        id: b.id,
        name: b.handle,
        nickname: 'Bravo',
        hasAvatar: false,
        profileVersion: 0,
      })
      await a(profile, null, 404)
      assert.equal((await avatar()).statusCode, 404)
      await hidden(a, b)
      await request(a, b.handle, 409)
      await request(b, a.handle, 409)
      for (const action of ['accept', 'decline', 'cancel']) await handle(admin, first, action, 404)
      await handle(a, first, 'accept', 404)
      await handle(a, first, 'decline', 404)
      await handle(b, first, 'cancel', 404)
      await handle(a, first, 'cancel')
      const second = await invite(a, b)
      assert.notEqual(first, second)
      await handle(b, first, 'accept', 404)
      await handle(b, second, 'decline')
      assert.deepEqual(await book(a), empty)
      const third = await invite(a, b)
      await change(b, a, 'block')
      assert.deepEqual(await book(a), empty)
      assert.deepEqual(ids((await book(b)).blocked), [a.id])
      assert.deepEqual(await request(a, b.handle, 404), missing)
      await change(a, b, 'unblock', 404)
      await change(b, a, 'unblock')
      await handle(b, third, 'accept', 404)
      await hidden(b, a)
      await connect(b, a)
      await request(b, a.handle, 409)
      const seen = await a(profile)
      assert.equal(seen.signature, details.signature)
      assert.deepEqual(seen.projects, [])
      assert.equal((await avatar()).headers['content-type'], 'image/webp')
      await b('/projects/join', await a(project + '/invites', {}))
      assert.deepEqual(ids((await a(profile)).projects), [p])
      await connect(a, c)
      assert.deepEqual(contacts((await a('/direct')).items), [b.id, c.id])
      const initial = await summary(a, b)
      assert.equal(initial.last, null)
      assert.equal(initial.unread, 0)
      assert.equal(initial.revision, '0')
      assert.equal(initial.historyRevision, '0')
      assert.deepEqual(await a(dialog(b)), {
        items: [],
        hasOlder: false,
        hasNewer: false,
        readThrough: 0,
        revision: '0',
        historyRevision: '0',
      })
      for (const path of ['/direct', '/friends', dialog(b), profile]) {
        const response = await f.inject({ url: '/api' + path, headers: { cookie: a.cookie } })
        assert.equal(response.statusCode, 200)
        assert.equal(response.headers['cache-control'], 'no-store')
      }
    },
  )
  await t.test(
    'direct messages require only text, strict cursors, and the correct participant pair',
    async () => {
      for (const bad of [
        { body: '' },
        { body: ' \r\n  ' },
        { body: '\0' },
        { body: '\u200b' },
        { body: '\ud800' },
        { body: '🌱'.repeat(2001) },
        { sender: c.id },
        { refs: [] },
        { key: 'not a uuid' },
      ])
        await a(dialog(b), { key: key(), body: '文本', ...bad }, 400)
      for (const q of [
        'before=0',
        'after=-1',
        'after=1&before=2',
        'after=0&before=3',
        'after=01',
        'limit=20',
      ])
        await a(dialog(b) + '?' + q, null, 400)
      const other = await send(a, c, '隔离对话')
      assert.equal((await summary(a, c)).last.id, other.id)
      for (const q of ['before', 'after']) await a(dialog(b) + '?' + q + '=' + other.id, null, 404)
      await mark(a, b, other.id, 404)
      await revise(a, b, other, '更改他人对话', 404)
      await withdraw(a, b, other, 404)
      await hidden(admin, a, other)
      assert.ok(!JSON.stringify(await b('/direct')).includes(other.body))
      assert.ok(!JSON.stringify(await a('/messages')).includes(other.body))
      assert.equal((await a('/direct')).items[0].peer.id, c.id)
    },
  )
  await t.test(
    'idempotent sends, optimistic edits, tombstones, personal read positions and revision counters',
    async () => {
      const k = key()
      const payload = '  保留换行\r\n第二行  '
      const copies = await Promise.all(Array.from({ length: 6 }, () => send(a, b, payload, k)))
      const first = copies[0]
      for (const m of copies) assert.deepEqual(m, first)
      assert.deepEqual(await send(a, b, payload, k.toUpperCase()), first)
      assert.equal(first.body, '保留换行\n第二行')
      assert.deepEqual(Object.keys(first).sort(), [
        'body',
        'created',
        'edited',
        'id',
        'sender',
        'version',
        'withdrawn',
      ])
      await send(a, b, '改用同一请求标识', k, 409)
      assert.deepEqual((await a(dialog(b))).items, [first])
      const sent = await summary(a, b),
        received = await summary(b, a)
      assert.deepEqual(sent.last, first)
      assert.equal(sent.unread, 0)
      assert.equal(sent.readThrough, 0)
      assert.equal(received.latestUnread, first.id)
      assert.equal(received.unread, 1)
      const reply = await send(b, a, '只属于本对话', k)
      assert.equal((await summary(b, a)).unread, 1)
      assert.equal((await summary(a, b)).latestUnread, reply.id)
      await revise(b, a, first, '不能改别人的私信', 403)
      await withdraw(b, a, first, 403)
      const changes = await Promise.all(
        ['修订一', '修订二'].map((body) => revise(a, b, first, body, [200, 409])),
      )
      const revised = changes.find((m) => m.version === 2)
      assert.ok(revised.edited && changes.filter((m) => m.message).length === 1)
      assert.deepEqual(await send(a, b, payload, k), revised)
      await withdraw(a, b, first, 409)
      const removed = await withdraw(a, b, revised)
      assert.ok(removed.withdrawn && !removed.body && !removed.edited)
      assert.deepEqual(await withdraw(a, b, revised), removed)
      assert.deepEqual(await send(a, b, payload, k), removed)
      await revise(a, b, removed, '恢复已撤回', 409)
      const page = await b(dialog(a))
      assert.deepEqual(page.items, [removed, reply])
      assert.equal(page.historyRevision, '2')
      assert.equal((await summary(b, a)).unread, 0)
      assert.equal((await summary(b, a)).latestUnread, 0)
      assert.equal((await summary(a, b)).unread, 1)
      await Promise.all([mark(a, b, first.id), mark(a, b, reply.id)])
      assert.deepEqual(await mark(a, b, first.id), { readThrough: reply.id })
      assert.equal((await summary(a, b)).unread, 0)
      assert.equal((await b(dialog(a))).revision, page.revision)
      const own = await a(dialog(b))
      assert.equal(own.historyRevision, page.historyRevision)
      assert.ok(BigInt(own.revision) > BigInt(page.revision))
      assert.equal((await summary(a, b)).revision, own.revision)
      assert.equal((await a('/direct')).items[0].peer.id, b.id)
    },
  )
  await t.test(
    '50-message windows recover a long unread interval without gaps, including earlier revisions',
    async () => {
      await connect(b, c)
      const messages = [await send(b, c, '🌱'.repeat(2000))]
      for (let i = 0; i < 11; i++)
        messages.push(
          ...(await Promise.all(
            Array.from({ length: 10 }, (_, j) => send(b, c, '演出安排 ' + (i * 10 + j))),
          )),
        )
      messages.sort((x, y) => x.id - y.id)
      const initial = await summary(c, b)
      assert.equal(initial.unread, messages.length)
      assert.equal(initial.latestUnread, messages.at(-1).id)
      const head = await c(dialog(b) + '?after=0')
      assert.equal(head.items.length, 50)
      assert.ok(!head.hasOlder && head.hasNewer)
      const middle = await c(dialog(b) + '?after=' + head.items.at(-1).id)
      assert.ok(middle.hasOlder && middle.hasNewer)
      const end = await c(dialog(b) + '?after=' + middle.items.at(-1).id)
      assert.ok(end.hasOlder && !end.hasNewer)
      assert.deepEqual([...head.items, ...middle.items, ...end.items], messages)
      const latest = await b(dialog(c))
      const previous = await b(dialog(c) + '?before=' + latest.items[0].id)
      const earliest = await b(dialog(c) + '?before=' + previous.items[0].id)
      assert.ok(latest.hasOlder && !latest.hasNewer && previous.hasOlder && previous.hasNewer)
      assert.ok(!earliest.hasOlder && earliest.hasNewer)
      assert.deepEqual([...earliest.items, ...previous.items, ...latest.items], messages)
      const older = await b(dialog(c) + '?before=' + earliest.items[0].id)
      const newer = await c(dialog(b) + '?after=' + latest.items.at(-1).id)
      assert.ok(older.hasNewer && !older.hasOlder && older.items.length === 0)
      assert.ok(newer.hasOlder && !newer.hasNewer && newer.items.length === 0)
      await mark(c, b, head.items.at(-1).id)
      const changed = await revise(b, c, messages[1], '更早的修订')
      await withdraw(b, c, messages.at(-1))
      const updated = await summary(c, b)
      assert.equal(updated.historyRevision, '2')
      assert.equal(updated.unread, messages.length - 51)
      assert.equal(updated.latestUnread, messages.at(-2).id)
      assert.ok(updated.last.withdrawn && !updated.last.body)
      const refreshed = await c(dialog(b) + '?after=0')
      assert.equal(refreshed.historyRevision, updated.historyRevision)
      assert.deepEqual(refreshed.items[1], changed)
      assert.ok(!(await a(dialog(c))).items.some((m) => m.id === changed.id))
    },
  )
  await t.test(
    'projects never grant or withdraw friendship; re-adding restores history without resetting reads',
    async () => {
      const msgKey = key()
      const last = await send(a, b, '好友与项目相互独立', msgKey)
      const seen = await mark(b, a, last.id)
      await a(project + '/trash', { name: title, version: 1 })
      assert.deepEqual((await a(profile)).projects, [])
      assert.equal((await avatar()).statusCode, 200)
      assert.deepEqual((await summary(a, b)).last, last)
      await send(b, a, '回收站期间继续交流')
      await change(b, a, 'remove')
      await hidden(a, b, last)
      await hidden(b, a, last)
      await a(profile, null, 404)
      assert.equal((await avatar()).statusCode, 404)
      await send(a, b, last.body, msgKey, 404)
      await a('/project-trash/' + p + '/restore', { version: 2 })
      assert.deepEqual(ids((await a(profile)).projects), [p])
      await hidden(a, b, last)
      await connect(b, a)
      assert.deepEqual(await send(a, b, last.body, msgKey), last)
      const restored = await b(dialog(a))
      assert.equal(restored.readThrough, seen.readThrough)
      assert.equal(restored.items.filter((m) => m.id === last.id).length, 1)
      const next = await send(b, a, '话题二')
      await change(a, b, 'block')
      assert.deepEqual(ids((await book(a)).blocked), [b.id])
      assert.ok(!ids((await book(b)).blocked).includes(a.id))
      await hidden(a, b, next)
      await hidden(b, a, next)
      assert.deepEqual(await request(b, a.handle, 404), missing)
      await change(a, b, 'unblock')
      await hidden(a, b, next)
      await connect(b, a)
      assert.deepEqual((await summary(a, b)).last, next)
    },
  )
  await t.test(
    'simultaneous invitations, accept/cancel and a queued send reconcile at one pair lock',
    async () => {
      const left = await account(f, 'duet_left'),
        right = await account(f, 'duet_right')
      const results = await Promise.all([
        request(left, right.handle, [200, 409]),
        request(right, left.handle, [200, 409]),
      ])
      assert.equal(results.filter((v) => v.ok).length, 1)
      await hidden(left, right)
      const [sender, receiver] = results[0].ok ? [left, right] : [right, left]
      const { id } = (await book(receiver)).incoming[0]
      const actions = await Promise.all([
        handle(sender, id, 'cancel', [200, 404]),
        handle(receiver, id, 'accept', [200, 404]),
      ])
      assert.equal(actions.filter((v) => v.ok).length, 1)
      assert.equal((await book(left)).friends.length, actions[1].ok ? 1 : 0)
      assert.equal((await book(right)).friends.length, actions[1].ok ? 1 : 0)
      if (!actions[1].ok) await connect(left, right)
      const saved = await send(left, right, '已有历史')
      let blocked
      await transaction(f.db, async (db) => {
        await db.query('UPDATE direct_pairs SET friends=false WHERE low_uid=$1 AND high_uid=$2', [
          left.id,
          right.id,
        ])
        blocked = Promise.allSettled([
          send(left, right, '不得进入历史', key(), 404),
          revise(left, right, saved, '过期的修改', 404),
          mark(right, left, saved.id, 404),
        ])
        // Confirm all three writes are in flight before releasing the removal.
        const waiting = async () =>
          (
            await f.db.query(
              "SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock'",
            )
          ).rowCount
        for (let i = 0; i < 150 && (await waiting()) < 3; i++) await wait(15)
        assert.equal(await waiting(), 3)
      })
      for (const result of await blocked) if (result.status === 'rejected') throw result.reason
      await connect(left, right)
      const page = await right(dialog(left))
      assert.deepEqual(page.items, [saved])
      assert.equal(page.readThrough, 0)
    },
  )
  await t.test(
    'blank, user-specific SSE invalidations follow personal sessions across projects and account suspension',
    async (st) => {
      const sender = await account(f, 'stagehand')
      const peer = await account(f, 'performer')
      const second = await peer.otherSession()
      const path = '/projects/' + (await sender('/projects', { name: '工作中的另一个项目' })).id
      await a('/projects/join', await sender(path + '/invites', {}))
      const channels = {
        home: await stream(st, f, sender),
        project: await stream(st, f, sender, path + '/events'),
        recipient: await stream(st, f, peer),
        second: await stream(st, f, second),
        unrelated: await stream(st, f, a, path + '/events'),
        platform: await stream(st, f, admin),
      }
      const both = ['home', 'project', 'recipient', 'second']
      const senderOnly = ['home', 'project']
      const recipientOnly = ['recipient', 'second']
      const id = await invite(sender, peer)
      await expectOnly(channels, 'friends', both)
      await handle(peer, id, 'accept')
      await expectOnly(channels, 'friends', both)
      const message = await send(sender, peer, '正文不能出现在 SSE 中')
      await expectOnly(channels, 'social', both)
      await mark(second, sender, message.id)
      await expectOnly(channels, 'social', recipientOnly)
      assert.equal((await summary(peer, sender)).unread, 0)
      await mark(peer, sender, message.id)
      assert.deepEqual(await revise(sender, peer, message, '  ' + message.body), message)
      await expectOnly(channels, 'social', [])
      const updated = await revise(sender, peer, message, '修改')
      await expectOnly(channels, 'social', both)
      await withdraw(sender, peer, updated)
      await expectOnly(channels, 'social', both)
      await peer(
        '/account/profile',
        {
          profileVersion: (await peer('/me')).user.profileVersion,
          nickname: '新的演出名',
          signature: '仅对有权账号可见',
          avatar: image,
        },
        200,
        'PATCH',
      )
      await expectOnly(channels, 'friends', senderOnly)
      const card = (await summary(sender, peer)).peer
      assert.ok(card.nickname === '新的演出名' && card.hasAvatar)
      await change(peer, sender, 'block')
      await expectOnly(channels, 'friends', both)
      await hidden(sender, peer, message)
      await expectOnly(channels, 'friends', [])
      await change(peer, sender, 'unblock')
      await expectOnly(channels, 'friends', recipientOnly)
      await connect(peer, sender)
      await expectOnly(channels, 'friends', both)
      const final = await send(peer, sender, '暂停账号前的私信')
      await expectOnly(channels, 'social', both)
      const control = '/admin/ops/users/' + peer.id
      await admin(control + '/disable', { reason: '测试停用' })
      await expectOnly(channels, 'friends', senderOnly)
      await hidden(sender, peer, final)
      await sender('/profiles/' + peer.id, null, 404)
      assert.deepEqual(await book(sender), empty)
      assert.deepEqual(await request(sender, peer.handle, 404), missing)
      await peer('/friends', null, 401)
      await second('/direct', null, 401)
      await admin(control + '/enable', { reason: '测试恢复' })
      await expectOnly(channels, 'friends', senderOnly)
      const restored = await peer.otherSession()
      assert.deepEqual((await summary(sender, restored)).last, final)
      assert.equal((await summary(restored, sender)).readThrough, message.id)
    },
  )
  await t.test('a server and database restart preserves social state and retry results', async () => {
    const writer = await account(f, 'recover_text')
    await connect(writer, b)
    const pending = await invite(admin, writer)
    await invite(c, writer)
    await change(writer, c, 'block')
    const uuid = key()
    const first = await send(writer, b, '首条消息', uuid)
    await mark(b, writer, first.id)
    const edited = await revise(writer, b, first, '已修订')
    await withdraw(writer, b, await send(writer, b, '已撤回'))
    await send(writer, b, '未读消息')
    const state = () => Promise.all([book(writer), b(dialog(writer)), summary(b, writer)])
    const before = await state()
    assert.equal(before[2].unread, 1)
    await f.restart()
    assert.deepEqual(await send(writer, b, first.body, uuid), edited)
    assert.deepEqual(await state(), before)
    assert.deepEqual(await request(c, writer.handle, 404), missing)
    await handle(writer, pending, 'accept')
    assert.equal((await summary(admin, writer)).last, null)
    await hidden(admin, b, first)
  })
  await t.test(
    'limits apply to misses as well as valid handles without exposing blocked or disabled identities',
    async () => {
      const tester = await account(f, 'slow_sender')
      for (let i = 0; i < 12; i++) assert.deepEqual(await request(tester, 'missing_' + i, 404), missing)
      const response = await f.inject({
        method: 'POST',
        url: '/api/friends/requests',
        payload: { name: c.handle },
        headers: { cookie: tester.cookie, origin: f.address, 'x-orbit': '1' },
      })
      assert.equal(response.statusCode, 429)
      assert.equal(response.headers['retry-after'], '60')
      assert.deepEqual(await book(tester), empty)
    },
  )
})
