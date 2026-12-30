import type { FastifyRequest } from 'fastify'
import type { OpsProject, OpsProjectDetail } from '@orbit/contracts'
import { z } from 'zod'
import { GiB, maxProjectGiB } from '@orbit/contracts'
import { param, type Context } from '../context.ts'
import { many, one, check, transaction } from '../db.ts'
import { projectQuota } from '../files/storage.ts'
import { audit, onFailure } from '../security/audit.ts'
import { throttle } from '../security/limits.ts'
import { proof, reauthenticate } from '../security/reauth.ts'
import { unavailable } from '../project/lifecycle.ts'
import { collaborationEvent, storageTotals, workTotals } from './aggregates.ts'
import { Criteria, page, type Scope } from './query.ts'

function projectSummary(detail = false) {
  return `
    WITH ${workTotals}, ${storageTotals}, memberships AS (
      SELECT project,count(*)::int AS members FROM project_members WHERE left_at IS NULL GROUP BY project
    ), activity AS (
      SELECT project,max(created) AS last,bool_or(created>=$1 AND created<$2) AS active
      FROM project_events WHERE ${collaborationEvent} GROUP BY project
    )
    SELECT p.id,p.public_id AS "publicId",p.name,p.created,p.archived,p.creator,p.version,p.owner,c.name AS "creatorName",
      o.name AS "ownerName",o.disabled AS "ownerDisabled",coalesce(m.members,0) AS members,
      a.last AS "lastActivity",coalesce(a.active,false) AS active,
      coalesce(t.tasks,0) AS tasks,coalesce(t.done,0) AS done,
      coalesce(r.docs,0) AS docs,coalesce(r.canvases,0) AS canvases,
      coalesce(f.files,0) AS files,coalesce(s.bytes,0) AS bytes
      ${
        detail
          ? `,p.storage_limit,json_build_object('files',coalesce(f.files,0),'bytes',coalesce(s.bytes,0),
        'current',coalesce(s.current,0),'history',coalesce(s.history,0),'trash',coalesce(s.trash,0)) AS storage`
          : ''
      }
    FROM projects p JOIN users c ON c.id=p.creator JOIN users o ON o.id=p.owner
    LEFT JOIN task_totals t ON p.id=t.project LEFT JOIN resource_totals r ON p.id=r.project
    LEFT JOIN logical_files f ON p.id=f.project LEFT JOIN storage s ON p.id=s.project
    LEFT JOIN memberships m ON p.id=m.project LEFT JOIN activity a ON p.id=a.project
    WHERE p.deleted_at IS NULL`
}

export function projects(scope: Scope) {
  const c = new Criteria(),
    f = scope.filter
  c.value(scope.window.from)
  c.value(scope.window.to)
  c.search(f.q, 'id', 'name', 'owner', '"ownerName"')
  if (f.owner) c.where('owner=' + c.value(f.owner))
  if (f.status === 'archived') c.where('archived IS NOT NULL')
  if (f.status === 'open') c.where('archived IS NULL')
  if (f.day || f.status === 'active') c.where('active')
  if (f.metric) c.where(f.metric + '>0') // f.metric is a closed enum, never arbitrary SQL.
  const order = {
    activity: '"lastActivity" DESC NULLS LAST,id DESC',
    bytes: 'bytes DESC,id DESC',
    created: 'created DESC NULLS LAST,id DESC',
  }[f.sort]
  return page<OpsProject>(scope, projectSummary(), c, order)
}

export async function projectDetail(scope: Scope, req: FastifyRequest): Promise<OpsProjectDetail> {
  const project = param(req),
    { db, window } = scope
  const { storage_limit, ...row } = await one(db, projectSummary(true) + ' AND p.id=$3', [
    window.from,
    window.to,
    project,
  ])
  const candidates = await many(
    db,
    `
    SELECT u.id,u.name FROM users u JOIN project_members m ON m.uid=u.id
    WHERE m.project=$1 AND m.left_at IS NULL AND NOT u.disabled AND u.credential_state='active'
      AND u.id<>$2 AND u.id<>$3 ORDER BY u.id`,
    project,
    scope.uid,
    row.owner,
  )
  const [pending] = await many(
    db,
    `
    SELECT h.id,h.owner,h.candidate,u.name AS "candidateName",h.exceptional,h.expires
    FROM handovers h JOIN users u ON u.id=h.candidate
    WHERE h.project=$1 AND h.status='pending' AND h.expires>now()`,
    project,
  )
  const ownerUnavailable = await unavailable(db, row.owner, false)
  return {
    ...row,
    quota: projectQuota(storage_limit),
    ownerUnavailable,
    candidates,
    pending: pending || null,
  } as OpsProjectDetail
}

const expansion = proof
  .extend({
    expectedQuota: z.number().int().positive(),
    limitGB: z.number().int().positive().max(maxProjectGiB),
  })
  .strict()

export async function expandStorage(ctx: Context, req: FastifyRequest) {
  const p = param(req)
  const entry = {
    actor: req.user.id,
    entity: 'project',
    target: p,
    action: '扩容项目存储',
    requestId: req.id,
  }
  const quota = await onFailure(ctx.db, entry, async () => {
    check(req.admin, 403, '需要平台管理员权限')
    throttle(req, 'project-storage', req.user.id, 30)
    const input = expansion.parse(req.body)
    return transaction(ctx.db, async (c) => {
      await reauthenticate(c, req, input)
      const row = await one(
        c,
        'SELECT storage_limit FROM projects WHERE id=$1 AND deleted_at IS NULL FOR UPDATE',
        [p],
      )
      const previous = projectQuota(row.storage_limit)
      check(previous === input.expectedQuota, 409, '存储上限已变化，请刷新后重新确认')
      const next = input.limitGB * GiB
      check(next > previous, 400, '新上限必须高于当前容量')
      await c.query('UPDATE projects SET storage_limit=$2 WHERE id=$1', [p, next])
      await audit(c, { ...entry, details: { project: p, previousQuota: previous, quota: next } })
      return next
    })
  })
  ctx.notifyFiles(p)
  return { quota }
}
