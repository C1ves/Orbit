import type { FastifyRequest } from 'fastify'
import { passwordLength } from '@orbit/contracts'
import { z } from 'zod'
import { check, many, transaction, type DB } from '../db.ts'
import { matchesPassword } from '../password.ts'
import { consumeFactor } from './mfa.ts'
import { throttle } from './limits.ts'
import { audit, userEvent } from './audit.ts'

export const proof = z.object({
  password: z.string().min(passwordLength.min).max(256).optional(),
  factor: z.string().trim().min(1).max(96).optional(),
})

export type Proof = z.infer<typeof proof>

// Lock the principal before the session, using the same order as logout,
// role changes and recovery. Call inside the protected write transaction.
export async function reauthenticate(db: DB, req: FastifyRequest, input: Proof = {}): Promise<void> {
  if (!('release' in db)) return transaction(db, (c) => reauthenticate(c, req, input))
  const { password, factor } = proof.parse(input)
  const uid = req.user.id
  if (password || factor) throttle(req, 'verify', uid)
  const [user] = await many(
    db,
    "SELECT admin,password FROM users WHERE id=$1 AND NOT disabled AND credential_state='active' FOR UPDATE",
    uid,
  )
  check(user, 401, '请重新登录')
  const [session] = await many(
    db,
    "SELECT reauthenticated>clock_timestamp()-interval '5 min' AS recent,mfa_verified FROM sessions WHERE uid=$1 AND token=$2 AND expires>clock_timestamp() FOR UPDATE",
    uid,
    req.sid,
  )
  check(session && (!req.admin || user.admin), 401, '请重新登录')
  const [state] = await many(
    db,
    'SELECT mfa_secret IS NOT NULL AS bound FROM user_security WHERE uid=$1',
    uid,
  )
  check(!state?.bound || session.mfa_verified, 401, '请重新登录并完成多因素验证')
  if (!password && !factor) {
    check(session.recent, 428, '请重新验证身份')
    return
  }
  check(password && (await matchesPassword(user.password, password)), 403, '密码或验证信息错误')
  if (state?.bound) await consumeFactor(db, uid, factor)
  await db.query('UPDATE sessions SET reauthenticated=clock_timestamp() WHERE token=$1', [req.sid])
  await audit(db, userEvent(req, '重新验证身份', uid))
}
