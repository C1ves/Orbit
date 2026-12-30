import { randomBytes } from 'node:crypto'
import { z } from 'zod'
import type { Context } from '../context.ts'
import { check, many, one, transaction } from '../db.ts'
import { newPassword } from '../password.ts'
import { username } from './login.ts'
import { proof, reauthenticate } from './reauth.ts'
import { throttle } from './limits.ts'
import { audit, onFailure, userEvent } from './audit.ts'
import { differentPassword, recoveryDigest, replacePassword } from './passwords.ts'
import { invalidate, clearCredentials } from './sessions.ts'
import { startEnrollment, confirmEnrollment, mfaAvailable, issueBackups } from './mfa.ts'

const recovery = z
  .object({ name: username, code: z.string().trim().min(1).max(128), password: z.string().max(256) })
  .strict()
const verify = proof.required({ password: true }).strict()
const unavailable = '恢复码无效或重置申请已过期，请联系管理员核验'

export function personalSecurity(ctx: Context) {
  const { app, db } = ctx
  app.get('/api/account/security', async (req) => {
    const state = await one(
      db,
      'SELECT mfa_secret IS NOT NULL AS mfa,recovery_digest IS NOT NULL AS recovery,password_changed,reset_at,reset_expires,reset_completed,' +
        "(s.reauthenticated>now()-interval '5 minutes') IS TRUE AS recent,(SELECT count(*)::int FROM mfa_backups b WHERE b.uid=x.uid) AS backups " +
        'FROM user_security x JOIN sessions s ON s.uid=x.uid WHERE x.uid=$1 AND s.token=$2',
      [req.user.id, req.sid],
    )
    return {
      available: mfaAvailable(),
      mfa: state.mfa,
      required: false,
      backupRemaining: state.backups,
      recovery: state.recovery,
      recent: state.recent,
      passwordChanged: state.password_changed,
      resetAt: state.reset_at,
      resetExpires: state.reset_expires,
      resetCompleted: state.reset_completed,
    }
  })

  app.post('/api/account/reauth', async (req) => {
    const event = userEvent(req, '重新验证身份', req.user.id)
    return onFailure(db, event, async () => {
      await reauthenticate(db, req, verify.parse(req.body))
      return { ok: true }
    })
  })

  app.post('/api/account/password', async (req, reply) => {
    const uid = req.user.id
    const event = userEvent(req, '修改密码', uid)
    return onFailure(db, event, async () => {
      const data = verify.extend({ newPassword: z.string().max(256) }).parse(req.body)
      await transaction(db, async (c) => {
        await reauthenticate(c, req, data)
        const current = await one(c, 'SELECT password FROM users WHERE id=$1', [uid])
        const encoded = await differentPassword(data.newPassword, current.password, req.user.name)
        await replacePassword(c, uid, encoded)
        await audit(c, event)
      })
      ctx.disconnectUser(uid)
      clearCredentials(req, reply)
      return { ok: true }
    })
  })

  app.post('/api/account/recovery', async (req) => {
    const uid = req.user.id
    const event = userEvent(req, '签发密码恢复码', uid)
    return onFailure(db, event, () =>
      transaction(db, async (c) => {
        throttle(req, 'issue-recovery', uid)
        await reauthenticate(c, req, proof.strict().parse(req.body))
        const code = 'recover-' + randomBytes(24).toString('base64url')
        await c.query('UPDATE user_security SET recovery_digest=$2,reset_expires=NULL WHERE uid=$1', [
          uid,
          recoveryDigest(uid, code),
        ])
        await audit(c, event)
        return { code }
      }),
    )
  })

  app.post('/api/auth/recover', async (req, reply) => {
    const event = userEvent(req, '完成密码重置')
    return onFailure(db, event, async () => {
      const name = username.safeParse((req.body as { name?: unknown })?.name)
      throttle(req, 'recover', name.data)
      const data = recovery.parse(req.body)
      newPassword(data.password, data.name)
      const uid = await transaction(db, async (c) => {
        const [user] = await many(
          c,
          "SELECT id,name,password FROM users WHERE lower(name)=lower($1) AND NOT disabled AND credential_state='active' FOR UPDATE",
          data.name,
        )
        event.target = user?.id
        const [state] = await many(
          c,
          'SELECT uid FROM user_security WHERE uid=$1 AND recovery_digest=$2 AND reset_expires>clock_timestamp() FOR UPDATE',
          user?.id || 0,
          recoveryDigest(user?.id || 0, data.code),
        )
        check(user && state, 400, unavailable)
        const encoded = await differentPassword(data.password, user.password, user.name)
        const consumed = await c.query(
          'UPDATE user_security SET recovery_digest=NULL WHERE uid=$1 AND reset_expires>clock_timestamp()',
          [user.id],
        )
        check(consumed.rowCount, 400, unavailable)
        await replacePassword(c, user.id, encoded, true)
        await audit(c, { ...event, actor: user.id })
        return user.id as number
      })
      ctx.disconnectUser(uid)
      clearCredentials(req, reply)
      return { ok: true }
    })
  })

  app.post('/api/account/backups', async (req) => {
    const uid = req.user.id
    const event = userEvent(req, '替换多因素备用码', uid)
    return onFailure(db, event, () =>
      transaction(db, async (c) => {
        const data = proof.required().strict().parse(req.body)
        await reauthenticate(c, req, data)
        const [state] = await many(
          c,
          'SELECT uid FROM user_security WHERE uid=$1 AND mfa_secret IS NOT NULL',
          uid,
        )
        check(state, 409, '请先绑定验证器')
        const issued = await issueBackups(c, uid)
        await audit(c, event)
        return issued
      }),
    )
  })

  for (const op of ['start', 'confirm']) {
    app.post('/api/auth/mfa/' + op, async (req, reply) => {
      const start = op === 'start'
      const uid = req.user.id
      const event = userEvent(req, start ? '发起验证器绑定' : '绑定验证器', uid)
      return onFailure(db, event, async () => {
        throttle(req, 'enroll-origin')
        const input = start
          ? proof.strict().parse(req.body)
          : z
              .object({
                factor: z
                  .string()
                  .trim()
                  .regex(/^\d{6}$/),
              })
              .strict()
              .parse(req.body)
        const result = await transaction(db, async (c) => {
          throttle(req, 'enroll', uid)
          await reauthenticate(c, req, start ? input : {})
          const [security] = await many(
            c,
            'SELECT mfa_secret IS NOT NULL AS bound FROM user_security WHERE uid=$1 FOR UPDATE',
            uid,
          )
          check(security && !security.bound, 409, '已绑定验证器')
          const response = start
            ? await startEnrollment(c, uid, req.user.name, req.sid)
            : await confirmEnrollment(c, uid, req.sid, input.factor!)
          if (!start) await invalidate(c, uid, false)
          await audit(c, { ...event, actor: uid })
          return response
        })
        if (!start) {
          ctx.disconnectUser(uid)
          clearCredentials(req, reply)
        }
        return result
      })
    })
  }
}
