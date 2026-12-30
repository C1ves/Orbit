import type { FastifyRequest } from 'fastify'
import type { OpsAudit, OpsUser, OpsUserDetail } from '@orbit/contracts'
import { param } from '../context.ts'
import { many, one } from '../db.ts'
import { activeGrant, online, usedToday } from './aggregates.ts'
import { userGrants } from './agents.ts'
import { Criteria, page, type Scope } from './query.ts'

// Password and factor state are projected to booleans only, and only for
// the requested account's detail. Never return a users row wholesale.
const summary = `
  SELECT u.id,u.name,u.admin,u.disabled,u.reserved,u.registered,u.last_login AS "lastLogin",
    u.credential_state AS state,${online} AS online,
    (SELECT count(*)::int FROM projects WHERE creator=u.id AND deleted_at IS NULL) AS created,
    (SELECT count(*)::int FROM projects WHERE owner=u.id AND deleted_at IS NULL) AS owned,
    (SELECT count(*)::int FROM project_members JOIN projects p ON p.id=project
      WHERE uid=u.id AND left_at IS NULL AND p.deleted_at IS NULL) AS joined,
    (SELECT count(*)::int FROM agent_grants WHERE uid=u.id AND ${activeGrant}) AS grants
  FROM users u`

export function users(scope: Scope) {
  const c = new Criteria(),
    f = scope.filter
  c.search(f.q, 'id', 'name')
  if (f.role)
    c.where(
      { admin: 'admin', member: 'NOT admin', reserved: 'reserved', registered: 'NOT reserved' }[f.role],
    )
  if (f.status === 'disabled') c.where('disabled')
  else if (f.status === 'pending') c.where("NOT disabled AND state<>'active'")
  else if (f.status) c.where('NOT disabled AND state=' + c.value(f.status))
  if (f.online) c.where(f.online === '1' ? 'online' : 'NOT online')
  if (f.day) c.where('id IN (SELECT uid FROM user_days WHERE day=' + c.value(f.day) + '::date)')
  else if (f.activity === 'today')
    c.where('id IN (SELECT uid FROM user_days WHERE day=' + usedToday + ')')
  else if (f.activity === 'active')
    c.where(`id IN (SELECT uid FROM user_days
    WHERE day>=(${c.value(scope.window.from)}::timestamptz AT TIME ZONE 'Asia/Shanghai')::date
    AND day<=${usedToday})`)
  return page<OpsUser>(scope, summary, c, 'id DESC')
}

const auditFields = `SELECT id,actor,action,created,source,entity,target,request_id AS "requestId",reason,details,
  CASE WHEN result IN ('成功','拒绝','失败') THEN result ELSE '失败' END AS result FROM platform_audit`

export async function userDetail(scope: Scope, req: FastifyRequest): Promise<OpsUserDetail> {
  const id = param(req, 'uid'),
    { db } = scope
  const row = await one(db, summary + ' WHERE u.id=$1', [id])
  const security = await one(
    db,
    `
    SELECT recovery_digest IS NOT NULL AS recovery,mfa_secret IS NOT NULL AS mfa,
      reset_at AS "resetAt",reset_expires AS "resetExpires",reset_completed AS "resetCompleted"
    FROM user_security WHERE uid=$1`,
    [id],
  )
  const projects = await many(
    db,
    `
    SELECT p.id,p.public_id AS "publicId",p.name,p.archived,p.creator=$1 AS created,p.owner=$1 AS owned,m.uid IS NOT NULL AS joined
    FROM projects p LEFT JOIN project_members m ON m.project=p.id AND m.uid=$1 AND m.left_at IS NULL
    WHERE p.deleted_at IS NULL AND (p.creator=$1 OR p.owner=$1 OR m.uid IS NOT NULL) ORDER BY p.id DESC`,
    id,
  )
  const agents = await userGrants(scope, id)
  const events = await many(
    db,
    auditFields +
      `
    WHERE (entity='user' AND target=$1 OR actor=$1) AND created>=$2 AND created<$3
    ORDER BY created DESC,id DESC LIMIT 20`,
    id,
    scope.window.from,
    scope.window.to,
  )
  return { ...row, ...security, projects, agents, events }
}

export function auditList(scope: Scope) {
  const c = new Criteria(),
    f = scope.filter
  c.where('created>=' + c.value(scope.window.from))
  c.where('created<' + c.value(scope.window.to))
  c.search(f.q, 'action', 'actor', 'target', '"requestId"', 'reason')
  if (f.uid) {
    const id = c.value(f.uid)
    c.where(`(actor=${id} OR (target=${id} AND entity='user'))`)
  }
  if (f.project) {
    const project = c.value(f.project)
    c.where(`(details->>'project'=${project}::text OR (target=${project}::int AND entity='project'))`)
  }
  if (f.result) c.where(f.result === 'ok' ? "result='成功'" : "result<>'成功'")
  return page<OpsAudit>(scope, auditFields, c, 'created DESC,id DESC')
}
