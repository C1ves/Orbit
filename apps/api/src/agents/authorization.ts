import type { FastifyRequest } from 'fastify'
import { type AgentScope, agentScopes } from '@orbit/contracts'
import { check, digest, one, many, type DB } from '../db.ts'
import { member, setActor } from '../context.ts'
import type { Principal } from './endpoint.ts'

type Window = { start: number; count: number; running: number }
const windows = new Map<string, Window>()
let prune = 0
function consume(key: string, limit: number) {
  const now = Date.now()
  if (now >= prune) {
    prune = now + 60_000
    for (const [id, row] of windows) if (row.start + 60_000 < now && !row.running) windows.delete(id)
  }
  const row = windows.get(key) ?? { start: now, count: 0, running: 0 }
  if (now - row.start >= 60_000) {
    row.start = now
    row.count = 0
  }
  windows.set(key, row)
  check(++row.count <= limit, 429, '请求过于频繁，请稍后重试')
  return row
}
export function fingerprint(req: FastifyRequest) {
  consume('ip:' + req.ip, 600)
  check(
    !req.headers.cookie && !req.headers['x-orbit'] && !req.headers['x-orbit-user'],
    401,
    '请仅使用个人 Agent 授权',
  )
  const match = /^Bearer (orb_[a-zA-Z0-9_-]{43})$/i.exec(req.headers.authorization || '')
  check(match, 401, '需要有效的 Bearer 授权')
  return digest(match[1])
}
export function enter(id: number) {
  const row = consume('agent:' + id, 120)
  check(row.running < 6, 429, '并发请求过多，请稍后重试')
  row.running++
  return () => {
    row.running--
  }
}
export type Ticket = {
  agent: number
  p: number
  uid: number
  scopes: AgentScope[]
  hash: string
  remaining: number
}
const valid = 'revoked IS NULL AND expires>clock_timestamp()'
const invalid = '授权无效或已失效，请由本人重新授权'
export async function identify(db: DB, hash: string): Promise<Ticket> {
  const [grant] = await many(
    db,
    `SELECT g.id AS agent,g.project AS p,g.uid,g.scopes,
  (extract(epoch from g.expires-clock_timestamp())*1000)::float8 AS remaining
  FROM agent_grants g JOIN users u ON u.id=g.uid
  JOIN projects p ON p.id=g.project AND p.deleted_at IS NULL
  JOIN project_members m ON m.project=g.project AND m.uid=g.uid
  WHERE g.fingerprint=$1 AND ${valid} AND NOT u.disabled AND u.credential_state='active' AND m.left_at IS NULL`,
    hash,
  )
  check(grant, 401, invalid)
  return { ...grant, hash }
}

// Lock the account, project and grant in the same order as the web management
// paths. The preliminary lookup above is never enough to authorize a commit.
export async function authorize(c: DB, t: Ticket, writing: boolean) {
  const { agent, p, uid } = t
  const [account] = await many(
    c,
    "SELECT id,name FROM users WHERE id=$1 AND NOT disabled AND credential_state='active' FOR SHARE",
    uid,
  )
  check(account, 401, invalid)
  await one(c, 'SELECT id FROM projects WHERE id=$1 FOR ' + (writing ? 'UPDATE' : 'SHARE'), [p])
  const project = await member(c, p, uid)
  const [grant] = await many(
    c,
    `SELECT id,name,preset,scopes,expires,owner_scope FROM agent_grants
    WHERE project=$1 AND uid=$2 AND id=$3 AND fingerprint=$4 AND ${valid} FOR SHARE`,
    p,
    uid,
    agent,
    t.hash,
  )
  check(grant, 401, invalid)
  const manage = !!(project.manage && grant.owner_scope)
  const effective = new Set<AgentScope>(
    grant.scopes.filter((scope: AgentScope) => Object.hasOwn(agentScopes, scope)),
  )
  if (!manage) effective.delete('tasks:assign')
  if (project.archived) {
    check(!writing, 409, '项目已归档，仅可读取')
    for (const scope of effective) if (!scope.endsWith(':read')) effective.delete(scope)
  }
  check(effective.has('tasks:read'), 403, '授权范围已改变')
  if (writing) await setActor(c, uid, 'agent', agent)
  const principal: Principal = { p, uid, agent, scopes: effective, project: { ...project, manage } }
  return { principal, account, grant }
}
export async function ensureValid(c: DB, t: Ticket) {
  const [row] = await many(
    c,
    `SELECT id FROM agent_grants WHERE id=$1 AND fingerprint=$2 AND ${valid}`,
    t.agent,
    t.hash,
  )
  check(row, 401, invalid)
}
