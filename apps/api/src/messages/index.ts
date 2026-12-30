import { z } from 'zod'
import { mentionNames, messageLength, messageReferenceLimit, type MessageInput } from '@orbit/contracts'
import type { FastifyRequest } from 'fastify'
import type { PoolClient } from 'pg'
import { id, identity, key, member, once, param, writeMember, type Context } from '../context.ts'
import { check, many, one, transaction, type DB } from '../db.ts'
import { history, pageId } from './history.ts'
import { inbox, mentions, message, referenceIndex } from './queries.ts'
import { directActions, directHistory, directInbox } from './direct.ts'
import { friendActions, friendBook } from './directFriends.ts'

const content = z.object({
  body: z
    .string()
    .max(messageLength)
    .refine((v) => !/[\0\p{Cs}]/u.test(v))
    .transform((v) => v.replaceAll('\r\n', '\n').trim()),
  refs: z
    .array(z.object({ kind: z.enum(['doc', 'task', 'file']), id }).strict())
    .max(messageReferenceLimit)
    .default([]),
})
const create = content.extend({ key, reply: id.optional() }).strict()
const update = content.extend({ version: id }).strict()
const remove = z.object({ version: id }).strict()
const seen = z.object({ through: id }).strict()
const notificationPage = z.object({ before: pageId.optional() }).strict()

async function validate(c: DB, p: number, uid: number, input: MessageInput) {
  check(input.body || input.refs.length, 400, '请输入消息或添加引用')
  const refs = await referenceIndex(c, p, input.refs)
  check(refs.size === input.refs.length, 400, '引用重复、已失效或不可访问')
  const names = mentionNames(input.body)
  if (!names.length) return []
  const found = await many(
    c,
    `SELECT u.id FROM users u
    JOIN project_members pm ON pm.project=$1 AND pm.uid=u.id AND pm.left_at IS NULL
    WHERE lower(u.name)=ANY($2::text[]) AND NOT u.disabled AND u.credential_state='active'
       AND u.id<>$3 ORDER BY u.id`,
    p,
    names,
    uid,
  )
  return found.map((r) => r.id)
}

// Fetch membership, receipts, references, messages and reply excerpts at
// one database snapshot. Any later activity is covered by the next delta.
function snapshot<T>(
  ctx: Context,
  req: FastifyRequest,
  read: (c: PoolClient, uid: number) => Promise<T>,
) {
  return transaction(ctx.db, async (c) => {
    await c.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY')
    const { id: uid } = await identity(c, req.sid)
    check(uid === req.user.id, 401, '登录账号已变更')
    return read(c, uid)
  })
}
export function discussions(ctx: Context) {
  const { app, db } = ctx
  app.get('/api/friends', (req) => snapshot(ctx, req, friendBook))
  app.get('/api/direct', (req) => snapshot(ctx, req, directInbox))
  app.get('/api/direct/:uid', (req) =>
    snapshot(ctx, req, (c, uid) => directHistory(c, uid, param(req, 'uid'), req.query)),
  )
  friendActions(ctx)
  directActions(ctx)
  const base = '/api/projects/:p/messages'
  app.get('/api/messages', (req) => snapshot(ctx, req, inbox))
  app.get('/api/messages/mentions', (req) =>
    snapshot(ctx, req, (c, uid) => mentions(c, uid, notificationPage.parse(req.query).before)),
  )
  app.get(base, (req) =>
    snapshot(ctx, req, async (c, uid) => {
      const p = param(req)
      await member(c, p, uid)
      return history(c, p, uid, req.query)
    }),
  )
  app.post(base, async (req) => {
    const p = param(req),
      uid = req.user.id
    const input = create.parse(req.body)
    return transaction(db, async (c) => {
      await writeMember(c, p, uid, false, req.sid)
      // Save only the id in the idempotency record. A retry after editing
      // or withdrawal must never return the earlier version of the body.
      const row = await once(c, p, uid, 'space-message', input, async () => {
        const tagged = await validate(c, p, uid, input)
        if (input.reply)
          await one(
            c,
            'SELECT id FROM space_messages WHERE project=$1 AND id=$2 AND withdrawn IS NULL',
            [p, input.reply],
          )
        return one(
          c,
          `INSERT INTO space_messages(project,author,body,refs,mentions,reply)
          VALUES($1,$2,$3,$4::jsonb,$5::int[],$6) RETURNING id`,
          [p, uid, input.body, JSON.stringify(input.refs), tagged, input.reply],
        )
      })
      return message(c, p, row.id)
    })
  })
  for (const verb of ['patch', 'delete'] as const) {
    app[verb](base + '/:m', async (req) => {
      const p = param(req),
        uid = req.user.id,
        m = param(req, 'm')
      const input = verb === 'patch' ? update.parse(req.body) : undefined
      const version = input?.version ?? remove.parse(req.body).version
      return transaction(db, async (c) => {
        await writeMember(c, p, uid, false, req.sid)
        const current = await one(
          c,
          'SELECT author,version,withdrawn FROM space_messages WHERE project=$1 AND id=$2 FOR UPDATE',
          [p, m],
        )
        check(current.author === uid, 403, '只能修改自己发送的消息')
        if (current.withdrawn && verb === 'delete') return message(c, p, m)
        check(!current.withdrawn && current.version === version, 409, '消息已更新或撤回，请核对后重试')
        if (input) {
          const tagged = await validate(c, p, uid, input)
          await c.query(
            `UPDATE space_messages SET body=$3,refs=$4::jsonb,mentions=$5::int[],edited=clock_timestamp(),version=version+1
            WHERE project=$1 AND id=$2`,
            [p, m, input.body, JSON.stringify(input.refs), tagged],
          )
        } else {
          await c.query(
            `UPDATE space_messages SET body='',refs='[]',mentions='{}',reply=NULL,
            withdrawn=clock_timestamp(),edited=NULL,version=version+1 WHERE project=$1 AND id=$2`,
            [p, m],
          )
        }
        return message(c, p, m)
      })
    })
  }
  app.post(base + '/read', async (req) => {
    const p = param(req),
      uid = req.user.id
    const { through } = seen.parse(req.body)
    return transaction(db, async (c) => {
      check((await identity(c, req.sid, true)).id === uid, 401, '登录账号已变更')
      // A receipt is personal state, so it remains available in archived rooms.
      await one(c, 'SELECT id FROM projects WHERE id=$1 FOR SHARE', [p])
      await member(c, p, uid)
      await one(c, 'SELECT id FROM space_messages WHERE project=$1 AND id=$2', [p, through])
      await c.query(
        `INSERT INTO space_receipts(project,uid,through) VALUES($1,$2,$3)
        ON CONFLICT(project,uid) DO UPDATE SET through=excluded.through
        WHERE space_receipts.through<excluded.through`,
        [p, uid, through],
      )
      return one(c, 'SELECT through AS "readThrough" FROM space_receipts WHERE project=$1 AND uid=$2', [
        p,
        uid,
      ])
    })
  })
}
