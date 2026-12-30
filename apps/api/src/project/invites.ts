import { randomBytes } from 'node:crypto'
import { z } from 'zod'
import { type Context, id, param, member, writeMember, identity } from '../context.ts'
import { check, one, many, type DB } from '../db.ts'
import { throttle } from '../security/limits.ts'
import { audit } from '../security/audit.ts'
import { transaction } from '../db.ts'
import { change, projectEvent } from './audit.ts'

const join = z.object({
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[0-9A-F]{12,32}$/),
  project: id.optional(),
})
const invalid = '邀请已失效或不适用于当前账号'
async function lookup(c: DB, code: string, uid: number, lock = false) {
  const [row] = await many(
    c,
    `SELECT i.project,i.id,i.recipient,p.name,m.removed,
    m.uid IS NOT NULL AND m.left_at IS NULL AS joined,i.consumed
   FROM invites i JOIN projects p ON p.id=i.project
   JOIN users u ON u.id=i.issuer JOIN project_members a ON a.uid=i.issuer AND a.project=p.id
   LEFT JOIN project_members m ON m.uid=$2 AND m.project=p.id
   WHERE i.code=$1 AND i.expires>clock_timestamp() AND i.revoked IS NULL
   AND p.deleted_at IS NULL AND p.archived IS NULL AND (i.recipient IS NULL OR i.recipient=$2)
   AND NOT u.disabled AND a.left_at IS NULL AND (a.role='admin' OR p.owner=u.id)` +
      (lock ? ' FOR SHARE OF i,u,a' : ''),
    code,
    uid,
  )
  check(row && (!row.consumed || row.joined), 400, invalid)
  check(!row.removed || row.recipient === uid, 403, '你已被移出该项目，请联系项目管理员重新邀请')
  return row
}

export function invitations(ctx: Context) {
  const { app, db } = ctx
  const base = '/api/projects/:p/invites'
  app.get(base, async (req) => {
    const p = param(req)
    await member(db, p, req.user.id, 'manage')
    return many(
      db,
      `SELECT i.id,i.issuer,i.recipient,i.expires,i.created,
     CASE WHEN i.consumed IS NOT NULL THEN 'used' WHEN i.revoked IS NOT NULL THEN 'revoked'
       WHEN i.expires<=now() THEN 'expired' ELSE 'active' END AS status,
     CASE WHEN i.expires>now() AND i.revoked IS NULL AND i.consumed IS NULL THEN i.code END AS code
     FROM invites i WHERE i.project=$1 ORDER BY (i.revoked IS NULL AND i.consumed IS NULL AND i.expires>now()) DESC, i.id DESC LIMIT 100`,
      p,
    )
  })
  app.post(base, async (req) => {
    const p = param(req),
      uid = req.user.id
    throttle(req, 'invite', uid, 24)
    const { recipient } = z
      .object({ recipient: id.optional() })
      .strict()
      .parse(req.body ?? {})
    const event = projectEvent(req, p, '创建邀请', p, 'invitation')
    return change(ctx, event, async (c) => {
      await writeMember(c, p, uid, 'manage', req.sid)
      if (recipient)
        await one(
          c,
          `SELECT 1 FROM project_members m JOIN users u ON m.uid=u.id
       WHERE m.project=$1 AND m.uid=$2 AND m.left_at IS NOT NULL AND NOT u.disabled FOR SHARE OF u`,
          [p, recipient],
        )
      const code = randomBytes(16).toString('hex').toUpperCase()
      const row = await one(
        c,
        'INSERT INTO invites(project,issuer,recipient,code) VALUES($1,$2,$3,$4) RETURNING id,code,expires',
        [p, uid, recipient, code],
      )
      event.target = row.id
      return row
    })
  })
  app.delete(base + '/:invitation', async (req) => {
    const p = param(req),
      target = param(req, 'invitation')
    return change(ctx, projectEvent(req, p, '撤销邀请', target, 'invitation'), async (c) => {
      await writeMember(c, p, req.user.id, 'manage', req.sid)
      await one(
        c,
        'UPDATE invites SET revoked=coalesce(revoked,now()) WHERE project=$1 AND id=$2 RETURNING id',
        [p, target],
      )
      return { ok: true }
    })
  })
  app.post('/api/projects/join/preview', async (req) => {
    const uid = req.user.id
    throttle(req, 'preview', uid, 20)
    const row = await lookup(db, join.parse(req.body).code, uid)
    return { id: row.project, name: row.name, joined: row.joined }
  })
  app.post('/api/projects/join', async (req) => {
    const uid = req.user.id
    throttle(req, 'join', uid, 20)
    const { code, project } = join.parse(req.body)
    const result = await transaction(db, async (c) => {
      check((await identity(c, req.sid, true)).id === uid, 401)
      const [p] = await many(
        c,
        'SELECT p.id FROM projects p JOIN invites i ON i.project=p.id WHERE i.code=$1 FOR UPDATE OF p',
        code,
      )
      check(p && (!project || p.id === project), 400, invalid)
      const row = await lookup(c, code, uid, true)
      if (!row.joined) {
        if (row.recipient) await c.query('UPDATE invites SET consumed=now() WHERE id=$1', [row.id])
        await c.query(
          `INSERT INTO project_members(project,uid) VALUES($1,$2)
          ON CONFLICT(project,uid) DO UPDATE SET joined=now(),left_at=NULL,removed=false,role='member'
          WHERE project_members.left_at IS NOT NULL`,
          [p.id, uid],
        )
        await audit(c, projectEvent(req, p.id, '加入项目', uid, 'membership'))
      }
      return p
    })
    ctx.notifyProfiles(result.id)
    return result
  })
}
