import type { FastifyInstance, FastifyRequest } from 'fastify'
import { AsyncLocalStorage } from 'node:async_hooks'
import type pg from 'pg'
import { roomIdentity, type ChatChange, type User } from '@orbit/contracts'
import { z } from 'zod'
import { check, one, type DB, digest, many } from './db.ts'
import { validSession } from './security/sessions.ts'
export const id = z.number().int().positive().max(2147483647)
export function param(req: FastifyRequest, key = 'p') {
  return id.parse(Number((req.params as Record<string, string>)[key]))
}
export const name = z.string().trim().min(1).max(100)
export const source = z.string().regex(/^(?:[a-f0-9-]{36}|d-\d{1,10}-\d{1,12})$/)
export const link = z.object({
  resource: id,
  source,
  text: z.string().optional(),
  strict: z.boolean().optional(),
})
export const key = z.uuid()
export type Access = {
  uid: number
  sid?: string
  project?: number
  agent?: number
  writing?: boolean
  management?: boolean
}
export type InboxScope = 'project' | 'user' | 'scope' | 'friends' | 'social'
export type Context = {
  app: FastifyInstance
  db: pg.Pool
  notify: (p: number, task?: number, origin?: unknown) => void
  notifyProfiles: (p: number) => void
  notifyChat: (p: number, uid: number, change: ChatChange) => void
  notifyFiles: (p: number) => void
  notifySnapshot: (p: number, resource: number) => void
  invalidateCatalog: (p?: number) => void
  disconnect: (sid: string) => void
  disconnectUser: (uid: number) => void
  disconnectAgent: (agent: number) => void
  disconnectProject: (p: number, uid?: number) => void
  closeProject: (p: number) => void
  onProjectClose: (listener: (p: number) => void) => void
  onInboxChange: (listener: (scope: InboxScope, id: number) => void) => void
  demote: (p: number, uid: number) => void
  trackAccess: (scope: Access, cancel: () => void) => () => void
}
declare module 'fastify' {
  interface FastifyRequest {
    user: User
    sid: string
    origin: string
    admin: boolean
  }
}
export async function identity(db: DB, sid: string, lock = false) {
  const [user] = await many(
    db,
    `SELECT u.id,u.name,coalesce(u.nickname,u.name) AS nickname,u.admin,s.expires FROM sessions s JOIN users u ON u.id=s.uid
     WHERE s.token=$1 AND ${validSession}` + (lock ? ' FOR SHARE OF u,s' : ''),
    sid,
  )
  check(user, 401, '请重新登录')
  return user
}
type Requirement = boolean | 'manage'
// Retain the original client epoch through asynchronous request handling.
// A mutation may wait for a lock past an entire delete/restore cycle.
export const requestedMembership = new AsyncLocalStorage<{ uid: number; p: number; key: string }>()
export async function member(db: DB, p: number, uid: number, requirement: Requirement = false) {
  const project = await one(
    db,
    `SELECT p.id,p.public_id AS "publicId",p.name,p.owner,p.creator,p.timezone,p.archived,p.version,p.epoch,m.access_epoch,
      CASE WHEN p.owner=m.uid THEN 'owner' ELSE m.role END AS role, (p.owner=m.uid OR m.role='admin') AS manage
     FROM projects p JOIN project_members m ON m.project=p.id JOIN users u ON u.id=m.uid
     WHERE p.id=$1 AND p.deleted_at IS NULL AND m.uid=$2 AND m.left_at IS NULL AND NOT u.disabled AND u.credential_state='active'`,
    [p, uid],
  )
  const expected = requestedMembership.getStore()
  if (expected?.p === p && expected.uid === uid)
    check(expected.key === roomIdentity(uid, project), 409, '项目访问状态已更新，请刷新后重试')
  check(requirement !== 'manage' || project.manage, 403, '需要项目管理权限')
  check(requirement !== true || project.owner === uid, 403, '仅项目所有者可以操作')
  return project
}
export async function setActor(c: DB, uid: number, source: 'web' | 'pi' | 'agent', agent?: number) {
  await c.query(
    "SELECT set_config('orbit.actor',$1,true),set_config('orbit.source',$2,true),set_config('orbit.agent',$3,true)",
    [String(uid), source, agent ? String(agent) : ''],
  )
}
// Hold principal and project locks through the mutation, including an idempotent replay.
export async function writeMember(
  c: DB,
  p: number,
  uid: number,
  requirement: Requirement = false,
  sid?: string,
  source: 'pi' | 'web' = 'web',
) {
  if (sid) check((await identity(c, sid, true)).id === uid, 401, '会话已结束')
  else await one(c, 'SELECT id FROM users WHERE id=$1 AND NOT disabled FOR SHARE', [uid])
  await one(c, 'SELECT id FROM projects WHERE id=$1 FOR UPDATE', [p])
  const project = await member(c, p, uid, requirement)
  check(!project.archived, 409, '项目已归档，仅可查看')
  await setActor(c, uid, source)
  return project
}
// Lock before looking up the key, including the first attempt.
export async function once(
  c: DB,
  p: number,
  uid: number,
  operation: string,
  body: { key: string },
  run: () => Promise<object>,
) {
  await one(c, 'SELECT id FROM projects WHERE id=$1 FOR UPDATE', [p])
  const args = [p, uid, operation, body.key]
  const hash = digest(JSON.stringify(body))
  const [prior] = await many(
    c,
    'SELECT digest,result FROM operation_keys WHERE project=$1 AND uid=$2 AND operation=$3 AND key=$4',
    ...args,
  )
  if (prior) {
    check(prior.digest === hash, 409, '请求标识已用于其他内容')
    return prior.result
  }
  const result = await run()
  await c.query('INSERT INTO operation_keys VALUES ($1,$2,$3,$4,$5,$6)', [...args, hash, result])
  return result
}
