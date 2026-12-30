import { randomBytes } from 'node:crypto'
import {
  accountNamePattern,
  usernamePattern,
  usernameRule,
  validNickname,
  nicknameRule,
  passwordLength,
} from '@orbit/contracts'
import { z } from 'zod'
import type { Context } from '../context.ts'
import { check, many, transaction } from '../db.ts'
import { hashPassword, matchesPassword, newPassword } from '../password.ts'
import { throttle, verifiedLogin } from './limits.ts'
import { audit, userEvent, onFailure } from './audit.ts'
import {
  challenge,
  clearCredentials,
  endBrowserSession,
  issue,
  setCredentials,
  setupDigest,
} from './sessions.ts'
import { differentPassword, replacePassword } from './passwords.ts'
import { consumeFactor } from './mfa.ts'

export const username = z.string().trim().min(1).max(24).regex(accountNamePattern)
const auth = z.object({ name: username, password: z.string().min(passwordLength.min).max(256) })
const invalid = '用户名或密码错误'
let fallback: Promise<string> | undefined
const dummy = () => (fallback ??= hashPassword(randomBytes(32).toString('base64url')))

export function loginRoutes(ctx: Context) {
  const { db, app } = ctx
  for (const op of ['login', 'register']) {
    app.post('/api/auth/' + op, async (req, reply) => {
      const action = op === 'login' ? '登录' : '注册'
      const event = userEvent(req, action)
      return onFailure(db, event, async () => {
        const parsedName = username.safeParse((req.body as { name?: unknown })?.name)
        throttle(req, op, parsedName.data)
        const body = auth.parse(req.body)
        if (op === 'register') {
          check(usernamePattern.test(body.name), 400, usernameRule)
          const nickname =
            z.object({ nickname: z.string().trim().optional() }).parse(req.body).nickname ?? body.name
          check(validNickname(nickname), 400, nicknameRule)
          check(body.name.toLowerCase() !== 'admin', 409, '用户名已被使用')
          const password = await hashPassword(newPassword(body.password, body.name))
          const issued = await transaction(db, async (c) => {
            const [user] = await many(
              c,
              'INSERT INTO users(name,password,registered,nickname) VALUES($1,$2,now(),$3) ON CONFLICT DO NOTHING RETURNING id',
              body.name,
              password,
              nickname,
            )
            check(user, 409, '用户名已被使用')
            await c.query('INSERT INTO user_security(uid,password_changed) VALUES($1,now())', [user.id])
            const credentials = await issue(c, req, user.id)
            await audit(c, userEvent(req, action, user.id))
            return credentials
          })
          ctx.disconnect(req.sid)
          return setCredentials(req, reply, issued)
        }
        const [known] = await many(
          db,
          'SELECT id,password FROM users WHERE lower(name)=lower($1)',
          body.name,
        )
        if (known) event.target = known.id
        const matches = await matchesPassword(known?.password ?? (await dummy()), body.password)
        check(matches && known, 401, invalid)
        const issued = await transaction(db, async (c) => {
          const [user] = await many(
            c,
            'SELECT id,credential_state,credential_expires FROM users WHERE id=$1 AND password=$2 AND NOT disabled FOR UPDATE',
            known.id,
            known.password,
          )
          check(user && user.credential_state !== 'pending', 401, invalid)
          const uid = user.id
          if (user.credential_state === 'temporary') {
            const consumed = await c.query(
              'UPDATE users SET credential_consumed=clock_timestamp() WHERE id=$1 AND credential_consumed IS NULL AND credential_expires>clock_timestamp()',
              [uid],
            )
            check(consumed.rowCount, 401, invalid)
            await audit(c, userEvent(req, '验证临时密码', uid))
            return issue(c, req, uid, 'password', false, user.credential_expires)
          }
          const [state] = await many(
            c,
            'SELECT mfa_secret IS NOT NULL AS bound FROM user_security WHERE uid=$1',
            uid,
          )
          const step = state?.bound ? 'factor' : undefined
          const credentials = await issue(c, req, uid, step)
          await audit(c, userEvent(req, step ? '登录密码已验证' : action, uid))
          return credentials
        })
        verifiedLogin(body.name)
        ctx.disconnect(req.sid)
        return setCredentials(req, reply, issued)
      })
    })
  }

  app.get('/api/auth/step', async (req) => {
    const [grant] = await many(
      db,
      "SELECT g.purpose AS step,g.expires FROM auth_grants g JOIN users u ON u.id=g.uid WHERE g.token=$1 AND NOT u.disabled AND g.expires>now() AND g.purpose IN ('password','factor')",
      setupDigest(req),
    )
    return grant || { step: null }
  })

  app.post('/api/auth/initialize', async (req, reply) => {
    const event = userEvent(req, '首次设置密码')
    return onFailure(db, event, async () => {
      throttle(req, 'initialize', setupDigest(req))
      const { password } = z
        .object({ password: z.string().max(256) })
        .strict()
        .parse(req.body)
      const uid = await transaction(db, async (c) => {
        const user = await challenge(c, req, 'password')
        event.target = user.uid
        const encoded = await differentPassword(password, user.password, user.name)
        const valid = await many(
          c,
          "SELECT id FROM users WHERE id=$1 AND credential_state='temporary' AND credential_expires>clock_timestamp() AND credential_consumed IS NOT NULL",
          user.uid,
        )
        check(valid.length && user.expires.getTime() > Date.now(), 400, '设置密码已过期，请在服务器重置')
        await replacePassword(c, user.uid, encoded)
        await audit(c, { ...event, actor: user.uid })
        return user.uid
      })
      ctx.disconnectUser(uid)
      clearCredentials(req, reply)
      return { ok: true }
    })
  })

  app.post('/api/auth/factor', async (req, reply) => {
    const event = userEvent(req, '多因素登录')
    return onFailure(db, event, async () => {
      throttle(req, 'factor-origin')
      const { factor } = z
        .object({ factor: z.string().trim().min(1).max(96) })
        .strict()
        .parse(req.body)
      const credentials = await transaction(db, async (c) => {
        const { uid } = await challenge(c, req, 'factor')
        event.target = uid
        throttle(req, 'factor', uid)
        const method = await consumeFactor(c, uid, factor)
        const session = await issue(c, req, uid, undefined, true)
        await audit(c, { ...event, actor: uid, details: { backup: method === 'backup' } })
        return session
      })
      ctx.disconnect(req.sid)
      return setCredentials(req, reply, credentials)
    })
  })

  app.post('/api/auth/logout', async (req, reply) => {
    await transaction(db, async (c) => {
      await endBrowserSession(c, req)
      await audit(c, userEvent(req, '退出登录', req.user?.id))
    })
    ctx.disconnect(req.sid)
    clearCredentials(req, reply)
    return { ok: true }
  })
}
