import { z } from 'zod'
import type { FastifyRequest } from 'fastify'
import type { OpsAgent, OpsAgentDetail, OpsError } from '@orbit/contracts'
import { param, type Context } from '../context.ts'
import { check, many, one, transaction } from '../db.ts'
import { audit, onFailure } from '../security/audit.ts'
import { category } from '../security/management.ts'
import { throttle } from '../security/limits.ts'
import { proof, reauthenticate } from '../security/reauth.ts'
import { Criteria, page, type Scope } from './query.ts'
import { agentStats } from './aggregates.ts'

export async function agentErrors({ db, window }: Scope, id?: number): Promise<OpsError[]> {
  return many(
    db,
    `
    SELECT r.request_id AS "requestId",g.id AS agent,g.uid,g.project,r.operation,r.status,r.duration,r.code,r.created
    FROM agent_requests r LEFT JOIN agent_grants g ON g.id=r.agent
      AND g.project IN (SELECT id FROM projects WHERE deleted_at IS NULL)
    WHERE r.created>=$1 AND r.created<$2 AND r.status>=400 AND ($3::int IS NULL OR r.agent=$3)
    ORDER BY r.created DESC,r.id DESC LIMIT ${id ? 20 : 6}`,
    window.from,
    window.to,
    id,
  )
}

// Grant names and scope metadata are visible to operations. Neither the
// lookup fingerprint nor any credential hint belongs in the response.
const grants = `
  WITH requests AS (
    SELECT agent,${agentStats} FROM agent_requests WHERE created>=$1 AND created<$2 GROUP BY agent
  )
  SELECT g.id,g.name,g.uid,u.name AS "userName",g.project,p.name AS "projectName",g.preset,g.scopes,
    g.created,g.expires,greatest(g.last_used,(SELECT max(r.created) FROM agent_requests r WHERE r.agent=g.id)) AS "lastUsed",g.revoked,
    CASE WHEN g.revoked IS NOT NULL THEN 'revoked' WHEN g.expires<=now() THEN 'expired' ELSE 'active' END AS status,
    coalesce(r.requests,0) AS requests,coalesce(r.failed,0) AS failed,r.duration
  FROM agent_grants g JOIN users u ON u.id=g.uid JOIN projects p ON p.id=g.project AND p.deleted_at IS NULL
  LEFT JOIN requests r ON r.agent=g.id`

export function agents(scope: Scope) {
  const f = scope.filter,
    c = new Criteria()
  c.value(scope.window.from)
  c.value(scope.window.to)
  c.search(f.q, 'id', 'name', '"userName"', '"projectName"')
  if (f.agent) c.where('id=' + c.value(f.agent))
  if (f.uid) c.where('uid=' + c.value(f.uid))
  if (f.project) c.where('project=' + c.value(f.project))
  if (f.status) c.where('status=' + c.value(f.status))
  if (f.failed === '1') c.where('failed>0')
  return page<OpsAgent>(scope, grants, c, '"lastUsed" DESC NULLS LAST,id DESC')
}
export function userGrants({ db, window }: Scope, uid: number) {
  return many(
    db,
    grants + ' WHERE g.uid=$3 ORDER BY (g.revoked IS NULL AND g.expires>now()) DESC, g.id DESC LIMIT 20',
    window.from,
    window.to,
    uid,
  )
}
export async function agentDetail(scope: Scope, req: FastifyRequest): Promise<OpsAgentDetail> {
  const id = param(req, 'id')
  const grant = await one(scope.db, grants + ' WHERE g.id=$3', [scope.window.from, scope.window.to, id])
  return { ...grant, errors: await agentErrors(scope, id) }
}

const command = proof.extend({ reason: z.string().trim().min(1).max(200) }).strict()
export async function revokeAgent(ctx: Context, req: FastifyRequest) {
  const id = param(req, 'id')
  const event = {
    actor: req.user.id,
    action: '撤销 Agent 授权',
    entity: 'agent',
    target: id,
    requestId: req.id,
  }
  const project = await onFailure(ctx.db, event, async () => {
    check(req.admin, 403, '需要平台管理员权限')
    throttle(req, 'revoke-agent', req.user.id, 30)
    const data = command.parse(req.body)
    return transaction(ctx.db, async (c) => {
      await reauthenticate(c, req, data)
      const [row] = await many(
        c,
        'UPDATE agent_grants SET revoked=now() WHERE id=$1 AND revoked IS NULL AND expires>now() RETURNING project,uid',
        id,
      )
      check(row, 409, '授权已失效，请刷新')
      await audit(c, {
        ...event,
        reason: category(data.reason),
        details: { project: row.project, uid: row.uid },
      })
      return row.project
    })
  })
  ctx.disconnectAgent(id)
  ctx.notify(project)
  return { ok: true }
}
