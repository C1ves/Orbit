import { messageLength, type DirectInbox, type DirectPage } from '@orbit/contracts'
import type { FastifyRequest } from 'fastify'
import { z } from 'zod'
import { id, key, param, type Context } from '../context.ts'
import { check, digest, many, one, transaction, type DB } from '../db.ts'
import { throttle } from '../security/limits.ts'
import { pageId } from './history.ts'
import { lockPair, peerJoin } from './directFriends.ts'

const body = z
  .string()
  // Match the editor's maxlength, including surrogate pairs.
  .refine((text) => text.length <= messageLength && !/[\0\p{Cs}]/u.test(text))
  .transform((text) => text.replace(/\r\n?/g, '\n').trim())
  .refine((text) => /[^\s\p{Default_Ignorable_Code_Point}\p{Cc}]/u.test(text))
// PostgreSQL's uuid type treats differently cased versions as the same key.
const send = z.strictObject({ key: key.transform((value) => value.toLowerCase()), body })
const edit = z.strictObject({ version: id, body })
const withdraw = z.strictObject({ version: id })
const read = z.strictObject({ through: id })
const paging = z
  .strictObject({
    before: pageId.optional(),
    after: z.union([z.literal('0').transform(() => 0), pageId]).optional(),
  })
  .refine((v) => v.before === undefined || v.after === undefined)

const fields = 'm.id,m.sender,m.body,m.created,m.edited,m.version,m.withdrawn IS NOT NULL AS withdrawn'
const marker = 'CASE WHEN d.low_uid=$1 THEN d.read_low ELSE d.read_high END'
const state = `${marker} AS "readThrough",
  (CASE WHEN d.low_uid=$1 THEN d.revision_low ELSE d.revision_high END)::text AS revision,
  d.history_revision::text AS "historyRevision"`
const belongs = 'm.low_uid=$1 AND m.high_uid=$2 AND m.id=$3'

export async function directInbox(c: DB, uid: number): Promise<DirectInbox> {
  const rows = await many(
    c,
    `SELECT row_to_json(peer) AS peer,${state},counts.*,recent.*
      FROM direct_pairs d ${peerJoin}
      CROSS JOIN LATERAL (
        SELECT count(*)::int AS unread,coalesce(max(m.id),0) AS "latestUnread"
        FROM direct_messages m WHERE m.low_uid=d.low_uid AND m.high_uid=d.high_uid
         AND m.sender=peer.id AND m.withdrawn IS NULL AND m.id>${marker}
      ) counts
      LEFT JOIN LATERAL (
        SELECT ${fields} FROM direct_messages m WHERE m.low_uid=d.low_uid AND m.high_uid=d.high_uid
        ORDER BY id DESC LIMIT 1
      ) recent ON true
      WHERE d.friends AND $1 IN (d.low_uid,d.high_uid)
      ORDER BY recent.id DESC NULLS LAST,lower(peer.nickname),lower(peer.name),peer.id`,
    uid,
  )
  return {
    items: rows.map(
      ({ peer, readThrough, revision, historyRevision, unread, latestUnread, ...last }) => ({
        peer,
        readThrough,
        revision,
        historyRevision,
        unread,
        latestUnread,
        last: last.id ? last : null,
      }),
    ),
  }
}

export async function directHistory(
  c: DB,
  uid: number,
  peer: number,
  raw: unknown,
): Promise<DirectPage> {
  const { before, after } = paging.parse(raw)
  const progress = await one(
    c,
    `SELECT ${state} FROM direct_pairs d ${peerJoin}
      WHERE d.friends AND d.low_uid=least($1::int,$2::int) AND d.high_uid=greatest($1,$2)`,
    [uid, peer],
  )
  const ids = [Math.min(uid, peer), Math.max(uid, peer)]
  const cursor = before ?? after
  if (cursor) await one(c, `SELECT 1 FROM direct_messages m WHERE ${belongs}`, [...ids, cursor])
  const forward = after !== undefined
  const rows = await many(
    c,
    `SELECT ${fields} FROM direct_messages m WHERE m.low_uid=$1 AND m.high_uid=$2
      ${forward ? 'AND m.id>$3 ORDER BY m.id' : before ? 'AND m.id<$3 ORDER BY m.id DESC' : 'ORDER BY m.id DESC'}
      LIMIT 51`,
    ...ids,
    ...(cursor === undefined ? [] : [cursor]),
  )
  const more = rows.length > 50
  const items = rows.slice(0, 50)
  return {
    ...progress,
    items: forward ? items : items.reverse(),
    hasOlder: forward ? !!after : more,
    hasNewer: forward ? more : !!before,
  }
}

async function conversation(c: DB, req: FastifyRequest) {
  const pair = await lockPair(c, req, param(req, 'uid'))
  check(pair.friends)
  return { pair, ids: [pair.low_uid, pair.high_uid] }
}

export function directActions({ app, db }: Context) {
  const base = '/api/direct/:uid'
  app.post(base, async (req) => {
    const uid = req.user.id
    throttle(req, 'direct-send', uid, 240, 1200)
    const input = send.parse(req.body)
    return transaction(db, async (c) => {
      const { ids } = await conversation(c, req)
      const values = [...ids, uid, input.key]
      const hash = digest(JSON.stringify([input.key, input.body]))
      const [previous] = await many(
        c,
        `SELECT ${fields},m.request_digest FROM direct_messages m
          WHERE m.low_uid=$1 AND m.high_uid=$2 AND m.sender=$3 AND m.client_key=$4`,
        ...values,
      )
      if (previous) {
        // Replays always use the current body or tombstone. There is no copy of the original text.
        const { request_digest, ...current } = previous
        check(request_digest === hash, 409, '请求标识已用于其他内容')
        return current
      }
      return one(
        c,
        `INSERT INTO direct_messages AS m (low_uid,high_uid,sender,client_key,body,request_digest)
          VALUES($1,$2,$3,$4,$5,$6) RETURNING ${fields}`,
        [...values, input.body, hash],
      )
    })
  })

  async function revise(req: FastifyRequest, remove: boolean) {
    const input = remove ? undefined : edit.parse(req.body)
    const version = input?.version ?? withdraw.parse(req.body).version
    const id = param(req, 'id')
    return transaction(db, async (c) => {
      const { ids } = await conversation(c, req)
      const args = [...ids, id]
      const current = await one(c, `SELECT ${fields} FROM direct_messages m WHERE ${belongs}`, args)
      check(current.sender === req.user.id, 403, '只能修改自己发送的私信')
      if (current.withdrawn && remove) return current
      check(!current.withdrawn && current.version === version, 409, '私信已更新或撤回，请核对后重试')
      if (input?.body === current.body) return current
      const change = input
        ? 'body=$4,edited=clock_timestamp()'
        : "body='',edited=NULL,withdrawn=clock_timestamp()"
      return one(
        c,
        `UPDATE direct_messages m SET version=version+1,${change} WHERE ${belongs} RETURNING ${fields}`,
        input ? [...args, input.body] : args,
      )
    })
  }
  app.patch(base + '/:id', (req) => revise(req, false))
  app.post(base + '/:id/withdraw', (req) => revise(req, true))
  app.post(base + '/read', async (req) => {
    const { through } = read.parse(req.body)
    return transaction(db, async (c) => {
      const { ids, pair } = await conversation(c, req)
      await one(c, `SELECT 1 FROM direct_messages m WHERE ${belongs}`, [...ids, through])
      const side = pair.low_uid === req.user.id ? 'low' : 'high'
      const previous = pair['read_' + side]
      if (through > previous)
        await c.query(
          `UPDATE direct_pairs SET read_${side}=$3,revision_${side}=revision_${side}+1
            WHERE low_uid=$1 AND high_uid=$2`,
          [...ids, through],
        )
      return { readThrough: Math.max(previous, through) }
    })
  })
}
