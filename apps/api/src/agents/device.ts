import { randomBytes, randomInt, randomUUID } from 'node:crypto'
import { roomIdentity } from '@orbit/contracts'
import { z } from 'zod'
import type { FastifyRequest } from 'fastify'
import { id, identity, writeMember, type Context } from '../context.ts'
import { check, digest, many, one, Problem, transaction, type DB } from '../db.ts'
import { audit, onFailure, userEvent } from '../security/audit.ts'
import { throttle } from '../security/limits.ts'
import { reauthenticate } from '../security/reauth.ts'
import { fingerprint } from './authorization.ts'
import { agentName, createGrant, issue, scopeSet } from './grants.ts'

// RFC 8628. Require manual entry on the trusted site. No codes in links,
// browser redirects, audit entries, grant names or request logs.
const alphabet = 'BCDFGHJKLMNPQRSTVWXZ'
const format = (code: string) => code.slice(0, 4) + '-' + code.slice(4)
const shortCode = z
  .string()
  .max(24)
  .regex(/^[a-zA-Z -]+$/)
  .transform((s) => s.toUpperCase().replace(/[ -]/g, ''))
  .pipe(
    z
      .string()
      .length(8)
      .refine((s) => [...s].every((c) => alphabet.includes(c))),
  )
const locate = z.object({ user_code: shortCode }).strict()
const choice = locate.extend({ id: z.uuid(), approve: z.literal(false) })
const approve = issue.extend({
  id: z.uuid(),
  user_code: shortCode,
  approve: z.literal(true),
  project: id,
  membership: z.string().min(1).max(64),
  expectedManage: z.boolean(),
})
const decision = z.discriminatedUnion('approve', [choice, approve])
const client = z.literal('orbit-cli')
const begin = z.object({ client_id: client, device_name: agentName.default('Orbit CLI') }).strict()
const exchange = z
  .object({
    client_id: client,
    device_code: z.string().regex(/^odc_[a-zA-Z0-9_-]{43}$/),
    grant_type: z.literal('urn:ietf:params:oauth:grant-type:device_code'),
  })
  .strict()
const unavailable = '未找到该设备码，请核对终端显示的短码'
const expired = '设备码已过期，请在终端重新登录'

async function purgeExpired(db: DB) {
  // Purge in small batches without contending with a concurrent decision.
  await db.query(`DELETE FROM device_authorizations WHERE id IN (
    SELECT id FROM device_authorizations WHERE expires<=now() ORDER BY expires LIMIT 100 FOR UPDATE SKIP LOCKED)`)
}

async function start(db: DB, site: string, name: string) {
  await purgeExpired(db)
  for (let i = 0; i < 4; i++) {
    const userCode = Array.from({ length: 8 }, () => alphabet[randomInt(alphabet.length)]).join('')
    const deviceCode = 'odc_' + randomBytes(32).toString('base64url')
    const row = await db.query(
      `INSERT INTO device_authorizations(id,site,device_hash,user_hash,device_name)
       VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`,
      [randomUUID(), site, digest(deviceCode), digest(userCode), name],
    )
    if (row.rowCount)
      return {
        device_code: deviceCode,
        user_code: format(userCode),
        verification_uri: site + '/device',
        expires_in: 600,
        interval: 3,
      }
  }
  throw new Problem(503, '请稍后重试')
}

async function pending(c: DB, site: string, code: string, key?: string) {
  const [row] = await many(
    c,
    `SELECT id,device_name,expires,state,clock_timestamp() AS server_time,expires>clock_timestamp() AS live
     FROM device_authorizations WHERE site=$1 AND user_hash=$2` + (key ? ' AND id=$3 FOR UPDATE' : ''),
    site,
    digest(code),
    ...(key ? [key] : []),
  )
  check(row, 404, unavailable)
  check(row.live, 410, expired)
  check(row.state === 'pending', 409, '该设备码已处理，请回到终端')
  return row
}

async function memberVersion(c: DB, p: number, uid: number) {
  return (await one(c, 'SELECT version FROM project_members WHERE project=$1 AND uid=$2', [p, uid]))
    .version
}

async function decide(ctx: Context, req: FastifyRequest) {
  const uid = req.user.id
  throttle(req, 'device-decision', uid, 15)
  const input = decision.parse(req.body)
  const entry = userEvent(req, input.approve ? '同意 CLI 设备登录' : '拒绝 CLI 设备登录', uid)
  return onFailure(ctx.db, entry, () =>
    transaction(ctx.db, async (c) => {
      const row = await pending(c, req.origin, input.user_code, input.id)
      let consent = null
      if (input.approve) {
        check(
          !input.name.toUpperCase().replace(/[ -]/g, '').includes(input.user_code),
          400,
          '授权名称不能包含设备码',
        )
        throttle(req, 'agent-create', uid, 20)
        await reauthenticate(c, req, input)
        const { project: p, membership, name, preset, days, extras, expectedManage } = input
        const project = await writeMember(c, p, uid, false, req.sid)
        check(roomIdentity(uid, project) === membership, 409, '成员身份已更新，请重新确认项目')
        // Never copy the submitted proof or short code to the pending approval.
        consent = {
          uid,
          sid: req.sid,
          p,
          membership,
          version: project.version,
          memberVersion: await memberVersion(c, p, uid),
          grant: { name, preset, days, extras, expectedManage },
          scopes: scopeSet(input, project.manage),
        }
        entry.details = { project: p }
      } else check((await identity(c, req.sid, true)).id === uid, 401)
      const result = await c.query(
        `UPDATE device_authorizations SET state=$2,consent=$3
       WHERE id=$1 AND expires>clock_timestamp()`,
        [row.id, input.approve ? 'approved' : 'denied', consent],
      )
      check(result.rowCount, 410, expired)
      await audit(c, entry)
      return { ok: true, approved: input.approve }
    }),
  )
}

async function redeem(ctx: Context, req: FastifyRequest, code: string) {
  const response = await transaction(ctx.db, async (c) => {
    // The first lock is always the short-lived device row. It has no foreign
    // keys to user/project data, so revocations never need this lock.
    const [row] = await many(
      c,
      `SELECT id,state,consent,expires,expires<=clock_timestamp() AS expired,poll_after>clock_timestamp() AS early
       FROM device_authorizations WHERE site=$1 AND device_hash=$2 FOR UPDATE`,
      req.origin,
      digest(code),
    )
    if (!row) return { error: 'invalid_grant' }
    if (row.expired) return { error: 'expired_token' }
    if (row.early || row.state === 'pending') {
      await c.query(
        `UPDATE device_authorizations SET poll_seconds=least(600,poll_seconds+$2),
         poll_after=clock_timestamp()+make_interval(secs=>least(600,poll_seconds+$2))
         WHERE id=$1`,
        [row.id, row.early ? 5 : 0],
      )
      return { error: row.early ? 'slow_down' : 'authorization_pending' }
    }
    // Claim exactly once. Database errors roll back both claim and issuance.
    await c.query('DELETE FROM device_authorizations WHERE id=$1', [row.id])
    if (row.state === 'denied') return { error: 'access_denied' }
    const { p, uid, sid, membership, version, scopes, grant } = row.consent
    const input = issue.parse(grant)
    let manage: boolean
    try {
      const project = await writeMember(c, p, uid, false, sid)
      manage = project.manage
      check(project.version === version && roomIdentity(uid, project) === membership)
      check((await memberVersion(c, p, uid)) === row.consent.memberVersion)
      check(JSON.stringify(scopes) === JSON.stringify(scopeSet(input, manage)))
    } catch (error) {
      if (error instanceof Problem && error.statusCode < 500) return { error: 'access_denied' }
      throw error
    }
    const live = await one(
      c,
      `SELECT $1::timestamptz>clock_timestamp() AS device,
       EXISTS(SELECT FROM sessions WHERE token=$2 AND expires>clock_timestamp()) AS session`,
      [row.expires, sid],
    )
    if (!live.device) return { error: 'expired_token' }
    if (!live.session) return { error: 'access_denied' }
    const issued = await createGrant(c, p, uid, input, manage, true)
    await audit(c, {
      actor: uid,
      requestId: req.id,
      entity: 'agent',
      action: '创建 Agent 授权',
      target: issued.grant.id,
      details: { project: p, device: true },
    })
    return {
      p,
      body: {
        access_token: issued.token,
        token_type: 'Bearer',
        expires_in: input.days * 86400,
        scope: issued.grant.scopes.join(' '),
      },
    }
  })
  if (response.body) {
    ctx.notify(response.p)
    return response.body
  }
  return { error: response.error }
}

async function revoke(ctx: Context, req: FastifyRequest) {
  const hash = fingerprint(req)
  const grant = await transaction(ctx.db, async (c) => {
    const [candidate] = await many(
      c,
      'SELECT uid,project FROM agent_grants WHERE fingerprint=$1 AND device_issued AND revoked IS NULL',
      hash,
    )
    if (!candidate) return
    await c.query('SELECT id FROM users WHERE id=$1 FOR SHARE', [candidate.uid])
    await c.query('SELECT id FROM projects WHERE id=$1 FOR SHARE', [candidate.project])
    const [row] = await many(
      c,
      `UPDATE agent_grants SET revoked=clock_timestamp()
      WHERE fingerprint=$1 AND device_issued AND revoked IS NULL RETURNING id,uid,project`,
      hash,
    )
    if (row)
      await audit(c, {
        actor: row.uid,
        entity: 'agent',
        target: row.id,
        action: '撤销 Agent 授权',
        requestId: req.id,
        details: { project: row.project, device: true },
      })
    return row
  })
  if (grant) {
    ctx.disconnectAgent(grant.id)
    ctx.notify(grant.project)
  }
  return { ok: true }
}

export function deviceLogin(ctx: Context) {
  const { app, db } = ctx
  // Also discard abandoned approvals when no other device starts a login.
  const timer = setInterval(() => {
    void purgeExpired(db).catch(() => console.error('设备登录清理暂时不可用'))
  }, 5 * 60_000)
  timer.unref()
  app.addHook('onClose', async () => clearInterval(timer))
  app.post('/api/device/inspect', { bodyLimit: 1024 }, async (req) => {
    throttle(req, 'device-inspect', req.user.id, 10)
    const { user_code } = locate.parse(req.body)
    const { id, device_name, expires, server_time } = await pending(db, req.origin, user_code)
    return { id, device_name, expires, server_time, user_code: format(user_code) }
  })
  app.post('/api/device/decision', { bodyLimit: 4096 }, async (req) => decide(ctx, req))
  // Keep form parsing out of every cookie-authenticated route.
  app.register(async (machine) => {
    machine.removeAllContentTypeParsers()
    machine.addContentTypeParser(
      'application/x-www-form-urlencoded',
      { parseAs: 'string', bodyLimit: 1024 },
      (_req, data, done) => {
        const pairs = new URLSearchParams(data.toString())
        const fields = Object.fromEntries(pairs)
        done(null, pairs.size === Object.keys(fields).length ? fields : null)
      },
    )
    machine.post('/api/device/code', { bodyLimit: 1024 }, async (req, reply) => {
      throttle(req, 'device-code', undefined, 10, 30)
      const result = begin.safeParse(req.body)
      if (!result.success) return reply.code(400).send({ error: 'invalid_request' })
      return start(db, req.origin, result.data.device_name)
    })
    machine.post('/api/device/token', { bodyLimit: 1024 }, async (req, reply) => {
      throttle(req, 'device-poll', undefined, 10, 600)
      const result = exchange.safeParse(req.body)
      if (!result.success) return reply.code(400).send({ error: 'invalid_request' })
      const grant = await redeem(ctx, req, result.data.device_code)
      if ('error' in grant) reply.code(400)
      return grant
    })
    machine.post('/api/device/revoke', { bodyLimit: 1024 }, async (req) => {
      check(req.body === undefined, 400)
      return revoke(ctx, req)
    })
  })
}
