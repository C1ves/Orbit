import { personFields } from '../profiles.ts'
import { z } from 'zod'
import { id, identity, member, param, type Context } from '../context.ts'
import { check, one, many, transaction, type DB } from '../db.ts'
import { validAssignee } from '../taskWrites.ts'
import { proof, reauthenticate } from '../security/reauth.ts'
import { change, projectEvent } from './audit.ts'

export function roster(db: DB, p: number) {
  return many(
    db,
    `SELECT ${personFields},u.disabled,m.version,m.joined,m.left_at,
    CASE WHEN p.owner=m.uid THEN 'owner' ELSE m.role END AS role
    FROM project_members m JOIN users u ON u.id=m.uid JOIN projects p ON p.id=m.project
    WHERE m.project=$1 ORDER BY p.owner=m.uid DESC,m.role='admin' DESC,m.joined NULLS FIRST,u.id`,
    p,
  )
}

async function inspect(c: DB, p: number, uid: number, who: number) {
  const project = await member(c, p, uid, uid === who ? false : 'manage')
  const target = await one(
    c,
    `SELECT m.uid AS id,u.name,m.role,m.version FROM project_members m
    JOIN users u ON u.id=m.uid WHERE m.project=$1 AND m.uid=$2 AND m.left_at IS NULL`,
    [p, who],
  )
  check(project.owner !== who, 403, '项目所有者请先完成所有权转移')
  check(uid === who || target.role === 'member', 403, '请先由所有者收回该成员的管理权限')
  const tasks = await many(
    c,
    `SELECT id,num,title,state,version FROM tasks WHERE project=$1 AND assignee=$2
    AND deleted IS NULL AND state<>'done' ORDER BY id`,
    p,
    who,
  )
  return { target, tasks, archived: !!project.archived, projectVersion: project.version }
}

async function reassign(c: DB, p: number, actor: number, task: number, from: number, to: number | null) {
  const prev = await one(
    c,
    "SELECT state FROM tasks WHERE project=$1 AND id=$2 AND assignee=$3 AND state<>'done' AND deleted IS NULL FOR UPDATE",
    [p, task, from],
  )
  const row = await one(
    c,
    `UPDATE tasks SET assignee=$2,state=CASE WHEN $2::int IS NULL THEN 'todo' ELSE state END,
   version=version+1 WHERE id=$1 RETURNING version,state`,
    [task, to],
  )
  await c.query(
    `INSERT INTO task_events(task,version,actor,action,previous,current,previous_assignee,next_assignee)
     VALUES($1,$2,$3,'handoff',$4,$5,$6,$7)`,
    [task, row.version, actor, prev.state, row.state, from, to],
  )
  if (!to && prev.state === 'review') {
    await c.query(
      'UPDATE task_files SET submitted_version=NULL WHERE task=$1 AND submitted_version IS NOT NULL',
      [task],
    )
  }
}

// Removing access while archived must not change task state until restoration.
export async function releaseDeparted(c: DB, p: number, actor: number) {
  const pending = await many(
    c,
    `SELECT t.id,t.assignee FROM tasks t JOIN project_members m ON m.project=t.project AND m.uid=t.assignee
    WHERE t.project=$1 AND t.deleted IS NULL AND t.state<>'done' AND m.left_at IS NOT NULL ORDER BY t.id`,
    p,
  )
  for (const row of pending) await reassign(c, p, actor, row.id, row.assignee, null)
  return pending.length
}

const departure = proof
  .extend({
    version: id,
    projectVersion: id,
    tasks: z.array(z.object({ id, version: id }).strict()),
    recipient: id.nullable().default(null),
    unassign: z.array(id).default([]),
  })
  .strict()

export function membership(ctx: Context) {
  const { app, db } = ctx
  const base = '/api/projects/:p/members'
  app.get(base, async (req) => {
    const p = param(req),
      uid = req.user.id
    return transaction(db, async (c) => {
      await c.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY')
      const project = await member(c, p, uid)
      const list = await roster(c, p)
      const counts = await many(
        c,
        `SELECT assignee,count(*)::int AS total FROM tasks
          WHERE project=$1 AND deleted IS NULL AND state<>'done' GROUP BY assignee`,
        p,
      )
      const totals = new Map(counts.map((x) => [x.assignee, x.total]))
      return {
        members: list.filter((u) => !u.left_at).map((u) => ({ ...u, open: totals.get(u.id) || 0 })),
        former: project.manage
          ? list
              .filter((u) => u.left_at)
              .map(({ id, name, left_at, disabled }) => ({ id, name, left_at, disabled }))
          : [],
      }
    })
  })
  app.patch(base + '/:uid/role', async (req) => {
    const p = param(req),
      target = param(req, 'uid'),
      uid = req.user.id
    const input = proof
      .extend({ role: z.enum(['member', 'admin']), version: id })
      .strict()
      .parse(req.body)
    const event = projectEvent(
      req,
      p,
      input.role === 'admin' ? '任命项目管理员' : '收回项目管理权',
      target,
      'membership',
    )
    const result = await change(ctx, event, async (c) => {
      await reauthenticate(c, req, input)
      // Archive freezes content and new access, but never blocks revocation.
      await identity(c, req.sid, true)
      await one(c, 'SELECT id FROM projects WHERE id=$1 FOR UPDATE', [p])
      const project = await member(c, p, uid, true)
      check(!project.archived || input.role === 'member', 409, '归档项目不能授予新权限')
      check(project.owner !== target, 403, '不能修改所有者的角色')
      if (input.role === 'admin') await validAssignee(c, p, target)
      const {
        rows: [row],
      } = await c.query(
        `UPDATE project_members SET role=$3 WHERE project=$1 AND uid=$2
        AND version=$4 AND left_at IS NULL AND role<>$3 RETURNING version`,
        [p, target, input.role, input.version],
      )
      check(row, 409, '成员已变化，请刷新')
      return row
    })
    if (input.role === 'member') ctx.demote(p, target)
    return result
  })
  app.get(base + '/:uid/handoff', async (req) =>
    transaction(db, async (c) => {
      await c.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY')
      return inspect(c, param(req), req.user.id, param(req, 'uid'))
    }),
  )
  for (const self of [true, false]) {
    app.post(self ? '/api/projects/:p/leave' : base + '/:uid/remove', async (req) => {
      const p = param(req),
        uid = req.user.id,
        who = self ? uid : param(req, 'uid')
      check(self || uid !== who, 403, '请使用退出项目')
      const input = departure.parse(req.body)
      const event = projectEvent(req, p, self ? '退出项目' : '移除项目成员', who, 'membership', {
        recipient: input.recipient,
        tasks: input.tasks.length,
      })
      const result = await change(ctx, event, async (c) => {
        await reauthenticate(c, req, input)
        await identity(c, req.sid, true)
        await one(c, 'SELECT id FROM projects WHERE id=$1 FOR UPDATE', [p])
        const { target, tasks, archived, projectVersion } = await inspect(c, p, uid, who)
        const expected = new Map(input.tasks.map((t) => [t.id, t.version]))
        check(
          target.version === input.version &&
            projectVersion === input.projectVersion &&
            tasks.length === expected.size &&
            tasks.every((t) => expected.get(t.id) === t.version),
          409,
          '成员或任务已更新，请核对新清单',
        )
        const unassign = new Set(input.unassign)
        check(
          input.unassign.every((t) => expected.has(t)),
          409,
          '任务清单已变化',
        )
        check(
          !input.recipient || (!self && input.recipient !== who && !archived),
          403,
          '不能指定此交接人',
        )
        await validAssignee(c, p, input.recipient)
        if (!archived)
          for (const task of tasks)
            await reassign(c, p, uid, task.id, who, unassign.has(task.id) ? null : input.recipient)
        await c.query(
          'UPDATE project_members SET left_at=now(),removed=$3 WHERE project=$1 AND uid=$2',
          [p, who, !self],
        )
        return { ok: true, handedOff: archived ? 0 : tasks.length }
      })
      ctx.disconnectProject(p, who)
      ctx.notifyFiles(p)
      return result
    })
  }
}
