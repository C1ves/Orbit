import { z } from 'zod'
import type { collab } from '../collab.ts'
import { identity, member, id, param, type Context } from '../context.ts'
import { one, many, check, type DB } from '../db.ts'
import { category } from '../security/management.ts'
import { onFailure } from '../security/audit.ts'
import { reauthenticate, proof } from '../security/reauth.ts'
import { change, projectEvent } from './audit.ts'
import { releaseDeparted } from './members.ts'

const captions = {
  archive: '归档项目',
  restore: '恢复项目',
  transfer: '发起所有权转移',
  cancel: '取消所有权转移',
  accept: '接受所有权转移',
  decline: '拒绝所有权转移',
}
type Action = keyof typeof captions
const input = proof
  .extend({
    version: id,
    candidate: id.optional(),
    transfer: id.optional(),
    reason: z.string().trim().min(5).max(160).optional(),
  })
  .strict()

export async function pending(c: DB, p: number) {
  return (
    (
      await many(
        c,
        `SELECT id,owner,candidate,exceptional,expires FROM handovers
   WHERE project=$1 AND status='pending' AND expires>now()`,
        p,
      )
    )[0] ?? null
  )
}
async function candidate(c: DB, p: number, uid: number) {
  const [row] = await many(
    c,
    `SELECT m.access_epoch FROM project_members m JOIN users u ON u.id=m.uid
  WHERE m.project=$1 AND m.uid=$2 AND m.left_at IS NULL AND NOT u.disabled AND u.credential_state='active' FOR SHARE OF m,u`,
    p,
    uid,
  )
  check(row, 409, '接任人已不在项目或账号不可用')
  return row
}
export async function unavailable(c: DB, owner: number, lock = true) {
  const row = await one(
    c,
    `SELECT disabled OR credential_state<>'active' OR
   (last_login IS NOT NULL AND last_login<now()-interval '30 days' AND
    NOT EXISTS(SELECT 1 FROM sessions s WHERE s.uid=u.id AND s.expires>now()) AND
    NOT EXISTS(SELECT 1 FROM user_days d WHERE d.uid=u.id AND d.day>=current_date-30))
    AS unavailable FROM users u WHERE id=$1` + (lock ? ' FOR SHARE' : ''),
    [owner],
  )
  return !!row.unavailable
}
async function transfer(
  c: DB,
  p: number,
  uid: number,
  project: { owner: number; version: number },
  admin: boolean,
  action: Action,
  b: z.infer<typeof input>,
) {
  await c.query(
    "UPDATE handovers SET status='expired',finished=now() WHERE project=$1 AND status='pending' AND expires<=now()",
    [p],
  )
  const [active] = await many(
    c,
    "SELECT * FROM handovers WHERE project=$1 AND status='pending' FOR UPDATE",
    p,
  )
  if (action === 'transfer') {
    check(!active, 409, '已有待确认的交接')
    check(b.candidate && b.candidate !== project.owner && b.candidate !== uid, 403, '请指定其他有效成员')
    if (admin) check(await unavailable(c, project.owner), 403, '现所有者可用，请由本人发起交接')
    const person = await candidate(c, p, b.candidate)
    return one(
      c,
      `INSERT INTO handovers(project,owner,candidate,proposer,exceptional,version,candidate_epoch)
     VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id,expires`,
      [p, project.owner, b.candidate, uid, admin, project.version, person.access_epoch],
    )
  }
  check(active && active.id === b.transfer, 409, '交接已处理或过期')
  if (action === 'cancel') {
    check(admin || uid === project.owner, 403, '无法取消此交接')
  } else {
    check(!admin && uid === active.candidate, 403, '限指定接任人处理')
    if (action === 'accept') {
      const person = await candidate(c, p, uid)
      check(
        active.version === project.version &&
          active.owner === project.owner &&
          active.candidate_epoch === person.access_epoch,
        409,
        '项目或接任人已变化，请重新发起',
      )
      const eligible = active.exceptional
        ? await unavailable(c, project.owner)
        : !(await one(c, 'SELECT disabled FROM users WHERE id=$1 FOR SHARE', [project.owner])).disabled
      check(eligible, 409, '原所有者状态已变化，请重新发起')
      if (active.exceptional) {
        const [proposer] = await many(
          c,
          'SELECT 1 FROM users WHERE id=$1 AND admin AND NOT disabled FOR SHARE',
          active.proposer,
        )
        check(proposer, 409, '异常交接需重新核验')
      }
      await c.query('UPDATE projects SET owner=$2,version=version+1 WHERE id=$1', [p, uid])
      await c.query('SELECT remove_management($1,$2)', [p, project.owner])
      // Changing an admin's membership marker during promotion is not a
      // demotion. Keep existing grants within their original scope ceiling.
      await c.query("UPDATE project_members SET role='member' WHERE project=$1 AND uid IN ($2,$3)", [
        p,
        project.owner,
        uid,
      ])
    }
  }
  const status = action === 'accept' ? 'accepted' : action === 'decline' ? 'declined' : 'cancelled'
  await c.query('UPDATE handovers SET status=$1,finished=now() WHERE id=$2', [status, active.id])
  return { ok: true }
}

export function lifecycle(ctx: Context, live: Awaited<ReturnType<typeof collab>>) {
  for (const admin of [false, true]) {
    const base = admin ? '/api/admin/ops/projects/:p/' : '/api/projects/:p/'
    for (const action of Object.keys(captions) as Action[]) {
      if (admin && (action === 'accept' || action === 'decline')) continue
      ctx.app.post(base + action, async (req) => {
        const p = param(req),
          uid = req.user.id
        const b = input.parse(req.body)
        const status = action === 'archive' || action === 'restore'
        const event = {
          ...projectEvent(req, p, (admin ? '平台' : '') + captions[action], p, 'project', {
            exceptional: admin,
            candidate: b.candidate ?? null,
            transfer: b.transfer ?? null,
          }),
          reason: admin && b.reason ? category(b.reason) : undefined,
        }
        const run = () =>
          change(ctx, event, async (c) => {
            await reauthenticate(c, req, status ? {} : b)
            const user = await identity(c, req.sid, true)
            if (admin) check(user.admin && b.reason, 403, '需要平台权限并填写处置原因')
            const project = await one(
              c,
              'SELECT id,owner,version,archived FROM projects WHERE id=$1 AND deleted_at IS NULL FOR UPDATE',
              [p],
            )
            if (!admin) await member(c, p, uid, action !== 'accept' && action !== 'decline')
            check(b.version === project.version, 409, '项目已变更，请刷新')
            if (!status) {
              check(!project.archived, 409, '项目已归档')
              return transfer(c, p, uid, project, admin, action, b)
            }
            const archive = action === 'archive'
            check(!!project.archived !== archive, 409, '项目状态已变化')
            if (archive) {
              await c.query(
                'UPDATE invites SET revoked=now() WHERE project=$1 AND revoked IS NULL AND expires>now()',
                [p],
              )
              await c.query(
                "UPDATE handovers SET status='cancelled',finished=now() WHERE project=$1 AND status='pending'",
                [p],
              )
            }
            const row = await one(
              c,
              `UPDATE projects SET archived=CASE WHEN $2 THEN now() ELSE NULL END,
          epoch=epoch+1,version=version+1 WHERE id=$1 RETURNING version,archived`,
              [p, archive],
            )
            return { ...row, unassigned: archive ? 0 : await releaseDeparted(c, p, uid) }
          })
        if (!status) return run()
        // Preflight before pausing any room. Recheck within the locked transaction.
        await onFailure(ctx.db, event, async () => {
          if (admin) check(req.admin && b.reason, 403, '请填写处置原因')
          else await member(ctx.db, p, uid, true)
          await reauthenticate(ctx.db, req, b)
        })
        const result = await live.quiesce(p, run)
        ctx.disconnectProject(p)
        ctx.invalidateCatalog(p)
        ctx.notifyFiles(p)
        return result
      })
    }
  }
}
