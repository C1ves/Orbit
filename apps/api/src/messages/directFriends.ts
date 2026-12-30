import type { FriendBook, FriendRequest } from '@orbit/contracts'
import type { FastifyRequest } from 'fastify'
import { z } from 'zod'
import { identity, param, type Context } from '../context.ts'
import { check, many, one, transaction, type DB } from '../db.ts'
import { personFields } from '../profiles.ts'
import { throttle } from '../security/limits.ts'
import { username } from '../security/login.ts'

const request = z.strictObject({ name: username })
const empty = z.strictObject({})
const unavailable = '无法发送好友申请，请核对完整用户名'
const clearRequest = 'request_id=NULL,requester=NULL,requested=NULL'

// The caller always constrains the pair to the authenticated user. Project
// membership and platform administration cannot grant a private conversation.
export const peerJoin = `JOIN LATERAL (
  SELECT ${personFields} FROM users u
  WHERE u.id=CASE WHEN d.low_uid=$1 THEN d.high_uid ELSE d.low_uid END
    AND NOT u.disabled AND u.credential_state='active'
) peer ON true`

export async function friendBook(c: DB, uid: number): Promise<FriendBook> {
  const rows = await many(
    c,
    `SELECT row_to_json(peer) AS peer, d.friends, d.request_id AS id, d.requested AS created, d.requester
       FROM direct_pairs d ${peerJoin}
       WHERE $1 IN (d.low_uid,d.high_uid)
       AND (d.friends OR d.request_id IS NOT NULL OR
            CASE WHEN d.low_uid=$1 THEN d.blocked_low ELSE d.blocked_high END)
       ORDER BY d.request_id DESC NULLS LAST, lower(peer.nickname),lower(peer.name),peer.id`,
    uid,
  )
  const result: FriendBook = { friends: [], incoming: [], outgoing: [], blocked: [] }
  for (const row of rows) {
    if (row.friends) {
      result.friends.push(row.peer)
      continue
    }
    // Pending and blocked entries need an identity, not profile or avatar access.
    const peer = { ...row.peer, hasAvatar: false, profileVersion: 0 }
    if (row.id) {
      const item: FriendRequest = { id: row.id, created: row.created, peer }
      const list = row.requester === uid ? result.outgoing : result.incoming
      list.push(item)
    } else result.blocked.push(peer)
  }
  return result
}

// Every mutation (including replays) locks both active accounts and the same
// ordered pair. Removal, blocking and account suspension serialize with sends.
export async function lockPair(c: DB, req: FastifyRequest, peer: number, create = false) {
  const uid = req.user.id
  const ids = [Math.min(uid, peer), Math.max(uid, peer)]
  const active = await many(
    c,
    `SELECT id FROM users WHERE id IN ($1,$2) AND NOT disabled AND credential_state='active'
       ORDER BY id FOR SHARE`,
    ...ids,
  )
  check((await identity(c, req.sid, true)).id === uid, 401, '请重新登录')
  check(active.length === 2, 404, create ? unavailable : undefined)
  if (create)
    await c.query('INSERT INTO direct_pairs(low_uid,high_uid) VALUES($1,$2) ON CONFLICT DO NOTHING', ids)
  return one(c, 'SELECT * FROM direct_pairs WHERE low_uid=$1 AND high_uid=$2 FOR UPDATE', ids)
}

export function friendActions({ app, db }: Context) {
  const base = '/api/friends'
  app.post(base + '/requests', async (req) => {
    const uid = req.user.id
    throttle(req, 'friend-request', uid, 12, 120)
    const { name } = request.parse(req.body)
    return transaction(db, async (c) => {
      const [user] = await many(
        c,
        "SELECT id FROM users WHERE lower(name)=lower($1) AND NOT disabled AND credential_state='active'",
        name,
      )
      check(user, 404, unavailable)
      check(user.id !== uid, 400, '不能添加自己为好友')
      const pair = await lockPair(c, req, user.id, true)
      check(!pair.blocked_low && !pair.blocked_high, 404, unavailable)
      check(!pair.friends, 409, '你们已经是好友')
      check(
        !pair.request_id,
        409,
        pair.requester === uid ? '已发送好友申请，请等待对方处理' : '你已收到对方的好友申请，请先处理',
      )
      await c.query(
        `UPDATE direct_pairs SET request_id=nextval('friend_request_seq'),requester=$3,requested=clock_timestamp()
          WHERE low_uid=$1 AND high_uid=$2`,
        [pair.low_uid, pair.high_uid, uid],
      )
      return { ok: true }
    })
  })

  for (const action of ['accept', 'decline', 'cancel'] as const) {
    app.post(base + '/requests/:id/' + action, async (req) => {
      empty.parse(req.body)
      const id = param(req, 'id')
      const uid = req.user.id
      return transaction(db, async (c) => {
        const { peer } = await one(
          c,
          `SELECT CASE WHEN low_uid=$1 THEN high_uid ELSE low_uid END AS peer
             FROM direct_pairs WHERE $1 IN (low_uid,high_uid) AND request_id=$2`,
          [uid, id],
        )
        const pair = await lockPair(c, req, peer)
        // A cancelled request cannot be accepted after a later reapplication.
        check(pair.request_id === id && pair.requester === (action === 'cancel' ? uid : peer))
        await c.query(
          `UPDATE direct_pairs SET ${clearRequest},friends=$3 WHERE low_uid=$1 AND high_uid=$2`,
          [pair.low_uid, pair.high_uid, action === 'accept'],
        )
        return { ok: true }
      })
    })
  }

  for (const action of ['remove', 'block', 'unblock'] as const) {
    app.post(base + '/:uid/' + action, async (req) => {
      empty.parse(req.body)
      const peer = param(req, 'uid')
      return transaction(db, async (c) => {
        const pair = await lockPair(c, req, peer)
        const own = pair.low_uid === req.user.id ? 'blocked_low' : 'blocked_high'
        if (action === 'remove') check(pair.friends)
        else if (action === 'unblock') check(pair[own])
        else check(pair.friends || pair.request_id || pair[own])
        await c.query(
          `UPDATE direct_pairs SET ${clearRequest},friends=false,${own}=$3
            WHERE low_uid=$1 AND high_uid=$2`,
          [pair.low_uid, pair.high_uid, action === 'block'],
        )
        return { ok: true }
      })
    })
  }
}
