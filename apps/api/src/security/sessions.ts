import { randomBytes } from 'node:crypto'
import type { FastifyReply, FastifyRequest } from 'fastify'
import { check, digest, many, type DB } from '../db.ts'

export const setupCookie = 'orbit_setup'
export const setupDigest = (req: FastifyRequest) => digest(req.cookies[setupCookie] || '')
type Step = 'password' | 'factor'
type Issued = { token: string; step?: Step; expires?: Date }
const newToken = () => randomBytes(32).toString('base64url')

// Authentication and online counts share this predicate (users u, sessions s).
// Enrollment is optional. Once bound, only a factor-verified session is valid.
export const validSession = `s.expires>now() AND NOT u.disabled AND u.credential_state='active'
  AND (s.mfa_verified OR NOT EXISTS (
    SELECT 1 FROM user_security m WHERE m.uid=u.id AND m.mfa_secret IS NOT NULL
  ))`

export async function endBrowserSession(db: DB, req: FastifyRequest) {
  await db.query('DELETE FROM sessions WHERE token=$1', [req.sid])
  await db.query('DELETE FROM auth_grants WHERE token=$1', [setupDigest(req)])
  await db.query('DELETE FROM auth_enrollments WHERE binding IN ($1,$2)', [req.sid, setupDigest(req)])
}
export async function issue(
  db: DB,
  req: FastifyRequest,
  uid: number,
  step?: Step,
  verified = false,
  expires?: Date,
): Promise<Issued> {
  await endBrowserSession(db, req)
  await db.query('DELETE FROM sessions WHERE expires<=now()')
  await db.query('DELETE FROM auth_grants WHERE expires<=now()')
  await db.query('DELETE FROM auth_enrollments WHERE expires<=now()')
  const token = newToken()
  if (step) {
    const [grant] = await many(
      db,
      "INSERT INTO auth_grants(token,uid,purpose,expires) VALUES($1,$2,$3,least(clock_timestamp()+interval '5 minutes',$4::timestamptz)) RETURNING expires",
      digest(token),
      uid,
      step,
      expires,
    )
    return { token, step, expires: grant.expires }
  }
  await db.query(
    "INSERT INTO sessions(token,uid,expires,reauthenticated,mfa_verified) VALUES($1,$2,now()+interval '14 days',now(),$3)",
    [digest(token), uid, verified],
  )
  await db.query('UPDATE users SET last_login=now() WHERE id=$1', [uid])
  await db.query(
    "INSERT INTO user_days(uid,day) VALUES($1,(now() AT TIME ZONE 'Asia/Shanghai')::date) ON CONFLICT DO NOTHING",
    [uid],
  )
  return { token }
}

export function clearCredentials(req: FastifyRequest, reply: FastifyReply) {
  if (req.cookies.orbit) reply.clearCookie('orbit', { path: '/' })
  if (req.cookies[setupCookie]) reply.clearCookie(setupCookie, { path: '/api/auth' })
}

// Cookies are issued after commit only. The challenge cookie cannot be
// presented to projects, /me, admin, Agent, SSE or WebSocket routes.
export function setCredentials(req: FastifyRequest, reply: FastifyReply, issued: Issued) {
  const { step, expires, token } = issued
  if (step && req.cookies.orbit) reply.clearCookie('orbit', { path: '/' })
  if (!step && req.cookies[setupCookie]) reply.clearCookie(setupCookie, { path: '/api/auth' })
  reply.setCookie(step ? setupCookie : 'orbit', token, {
    path: step ? '/api/auth' : '/',
    httpOnly: true,
    sameSite: step ? 'strict' : 'lax',
    secure: req.origin.startsWith('https:'),
    maxAge: expires ? Math.max(1, Math.ceil((expires.getTime() - Date.now()) / 1000)) : 1209600,
  })
  return step ? { step, expires } : { ok: true }
}

// Call only inside a transaction. Recheck after locking the principal; a
// password/role change may have invalidated this challenge meanwhile.
export async function challenge(db: DB, req: FastifyRequest, purpose: Step) {
  const token = setupDigest(req)
  const [user] = await many(
    db,
    'SELECT u.id,u.name,u.password FROM users u JOIN auth_grants g ON u.id=g.uid WHERE g.token=$1 AND NOT u.disabled FOR UPDATE OF u',
    token,
  )
  check(user, 400, '验证已过期，请重新登录')
  const [grant] = await many(
    db,
    'SELECT expires FROM auth_grants WHERE token=$1 AND uid=$2 AND purpose=$3 AND expires>clock_timestamp() FOR UPDATE',
    token,
    user.id,
    purpose,
  )
  check(grant, 400, '验证已过期，请重新登录')
  return {
    uid: user.id as number,
    name: user.name as string,
    password: user.password as string,
    expires: grant.expires as Date,
  }
}

export async function invalidate(db: DB, uid: number, grants: boolean) {
  await db.query('DELETE FROM sessions WHERE uid=$1', [uid])
  await db.query('DELETE FROM auth_grants WHERE uid=$1', [uid])
  await db.query('DELETE FROM auth_enrollments WHERE uid=$1', [uid])
  if (grants)
    await db.query('UPDATE agent_grants SET revoked=now() WHERE uid=$1 AND revoked IS NULL', [uid])
  await db.query("SELECT pg_notify('orbit_revoke',$1)", [String(uid)])
}
