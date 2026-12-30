import type { FastifyRequest } from 'fastify'
import { z } from 'zod'
import type { Context } from '../context.ts'
import { check, many, one, transaction, type DB } from '../db.ts'
import { usablePasswordHash } from '../password.ts'
import { audit, onFailure } from './audit.ts'
import { invalidate } from './sessions.ts'
import { proof, reauthenticate } from './reauth.ts'
import { throttle } from './limits.ts'

const actions = {
  disable: '停用账号',
  enable: '恢复账号',
  invalidate: '使会话失效',
  reset: '发起密码重置',
  grant: '授予平台管理员',
  revoke: '撤销平台管理员',
  'reset-mfa': '本地重置多因素认证',
}
type Operation = keyof typeof actions
const inputSchema = proof.extend({ reason: z.string().trim().min(1).max(200) }).strict()
export const category = (reason: string) => {
  if (/丢失|被盗|泄露|异常|安全/.test(reason)) return '账号安全'
  if (/离职|岗位|交接|人事|调整/.test(reason)) return '岗位变更'
  if (/忘记|忘密|找回|申请|本人/.test(reason)) return '本人申请'
  if (/测试|演练/.test(reason)) return '运维演练'
  return '其他'
}

// Administrative changes and the deployment CLI must share the same lock.
// A per-user lock alone cannot prevent two concurrent last-admin removals.
const serialize = (db: DB) => db.query('SELECT pg_advisory_xact_lock(74187383)')
async function requireOtherAdmin(db: DB, uid: number) {
  const others = await many(
    db,
    "SELECT u.password FROM users u JOIN user_security s ON s.uid=u.id WHERE u.id<>$1 AND u.admin AND NOT u.disabled AND u.credential_state='active' " +
      "AND u.password LIKE '$argon2id$%' " +
      'AND (NOT u.reserved OR u.last_login IS NOT NULL OR s.password_changed IS NOT NULL OR EXISTS(SELECT 1 FROM sessions WHERE uid=u.id AND expires>now())) ORDER BY u.last_login DESC NULLS LAST',
    uid,
  )
  for (const other of others) if (await usablePasswordHash(other.password)) return
  check(false, 409, '至少保留一名可登录的平台管理员')
}

async function change(db: DB, uid: number, action: Operation, actor?: number) {
  const target = await one(
    db,
    'SELECT admin,disabled,credential_state FROM users WHERE id=$1 FOR UPDATE',
    [uid],
  )
  if (action === 'disable' || action === 'revoke') {
    check(actor !== uid, 403, '不能停用本人账号或撤销自己的管理员角色')
    if (target.admin && !target.disabled) await requireOtherAdmin(db, uid)
  }
  if (action === 'reset') {
    check(!target.disabled && target.credential_state === 'active', 409, '此账号暂时不能发起重置')
    const [row] = await many(
      db,
      "UPDATE user_security SET reset_at=now(),reset_by=$2,reset_expires=now()+interval '15 min',reset_completed=NULL " +
        'WHERE uid=$1 AND recovery_digest IS NOT NULL RETURNING reset_expires',
      uid,
      actor,
    )
    check(row, 409, '本人尚未领取密码恢复码，需另行核验身份')
    return { ok: true, expires: row.reset_expires.toISOString() as string }
  }
  if (action === 'disable' || action === 'enable') {
    const disabled = action === 'disable'
    check(target.disabled !== disabled, 409, '账号状态已变更，请刷新重试')
    await db.query('UPDATE users SET disabled=$2 WHERE id=$1', [uid, disabled])
  } else if (action === 'grant' || action === 'revoke') {
    const grant = action === 'grant'
    check(target.admin !== grant, 409, '平台角色已变更，请刷新重试')
    check(
      !grant || (!target.disabled && target.credential_state === 'active'),
      409,
      '请先启用并初始化该账号',
    )
    await db.query('UPDATE users SET admin=$2 WHERE id=$1', [uid, grant])
  } else if (action === 'reset-mfa') {
    check(actor === undefined, 403, '仅限本机部署者操作')
    const result = await db.query(
      'UPDATE user_security SET mfa_secret=NULL,mfa_last=NULL WHERE uid=$1 AND mfa_secret IS NOT NULL',
      [uid],
    )
    check(result.rowCount, 409, '尚未绑定验证器')
    await db.query('DELETE FROM mfa_backups WHERE uid=$1', [uid])
  } else check(action === 'invalidate', 400, '操作无效')
  await db.query(
    "UPDATE users SET credential_state='pending',credential_consumed=NULL,credential_expires=NULL WHERE id=$1 AND credential_state='temporary'",
    [uid],
  )
  await db.query('UPDATE user_security SET reset_expires=NULL WHERE uid=$1', [uid])
  await invalidate(db, uid, action === 'disable' || action === 'reset-mfa')
  return { ok: true }
}

export async function manageUser(
  ctx: Context,
  req: FastifyRequest,
  uid: number,
  action: Exclude<Operation, 'reset-mfa'>,
  input: unknown,
) {
  const event = {
    actor: req.user.id,
    entity: 'user',
    target: uid,
    action: actions[action],
    requestId: req.id,
  }
  const { response, joined } = await onFailure(ctx.db, event, async () => {
    throttle(req, 'manage', req.user.id, 30)
    const data = inputSchema.parse(input)
    return transaction(ctx.db, async (c) => {
      await serialize(c)
      check(req.admin, 403, '需要平台管理员权限')
      await reauthenticate(c, req, data)
      const response = await change(c, uid, action, req.user.id)
      await audit(c, { ...event, reason: category(data.reason) })
      const joined = ['enable', 'disable', 'grant', 'revoke'].includes(action)
        ? await many(
            c,
            'SELECT project FROM project_members JOIN projects p ON p.id=project WHERE uid=$1 AND left_at IS NULL AND p.deleted_at IS NULL',
            uid,
          )
        : []
      return { response, joined }
    })
  })
  if (action !== 'reset') ctx.disconnectUser(uid)
  for (const item of joined) ctx.notifyProfiles(item.project)
  return response
}

export async function manageLocally(
  pool: Context['db'],
  uid: number,
  action: 'grant' | 'revoke' | 'reset-mfa',
) {
  const event = {
    source: 'cli',
    entity: 'user',
    target: uid,
    action: actions[action],
    reason: '部署者核验',
  }
  return onFailure(pool, event, () =>
    transaction(pool, async (c) => {
      await serialize(c)
      await change(c, uid, action)
      await audit(c, event)
    }),
  )
}
