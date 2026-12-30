import type { FastifyRequest } from 'fastify'
import { id, member, writeMember } from '../context.ts'
import { type DB } from '../db.ts'
import { throttle } from '../security/limits.ts'
import { reauthenticate } from '../security/reauth.ts'
import { adminOnly, policy } from './config.ts'

export function modelEvent(req: FastifyRequest, action: string, project?: number, field = 'id') {
  const candidate = id.safeParse((req.body as Record<string, unknown> | undefined)?.[field])
  return {
    action,
    actor: req.user.id,
    entity: field === 'defaultModel' ? 'pi-settings' : 'pi-model',
    details: project ? { project } : {},
    target: candidate.success ? candidate.data : undefined,
    requestId: req.id,
  }
}

export async function authorizeModelChange(db: DB, req: FastifyRequest, project?: number) {
  const uid = req.user.id
  throttle(req, 'pi-config', uid, 45)
  if (project) await member(db, project, uid, 'manage')
  else await adminOnly(db, uid)
  // Reauthentication takes the principal and session locks first.
  await reauthenticate(db, req)
  if (project) await writeMember(db, project, uid, 'manage', req.sid)
  else await adminOnly(db, uid)
  return policy(db, !!project)
}
