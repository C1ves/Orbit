import { randomBytes } from 'node:crypto'
import { z } from 'zod'
import { agentPresetIds, presetScopes, unsafeAgentName, type AgentScope } from '@orbit/contracts'
import { identity, member, param, type Context } from '../context.ts'
import { check, digest, many, one, type DB } from '../db.ts'
import { change, projectEvent } from '../project/audit.ts'
import { throttle } from '../security/limits.ts'
import { proof, reauthenticate } from '../security/reauth.ts'

const fields = `id,name,preset,scopes,hint,created,expires,
  greatest(last_used,(SELECT max(r.created) FROM agent_requests r WHERE r.agent=agent_grants.id)) AS "lastUsed",rotated,revoked`
const options = proof.extend({ days: z.number().int().min(1).max(365).default(30) }).strict()
export const agentName = z
  .string()
  .trim()
  .min(1)
  .max(48)
  .regex(/^[^\p{Cc}\p{Cf}]+$/u)
  .refine((v) => !unsafeAgentName(v))
export const issue = options
  .extend({
    name: agentName,
    preset: z.enum(agentPresetIds).default('read'),
    expectedManage: z.boolean().optional(),
    extras: z
      .array(
        z.enum(['documents:read', 'canvases:read', 'files:read', 'files:revise', 'documents:propose']),
      )
      .max(5)
      .default([]),
  })
  .strict()
export function scopeSet(b: z.infer<typeof issue>, manage: boolean) {
  check(b.preset !== 'coordinate' || manage, 403, '项目协调需要项目管理权限')
  if (b.expectedManage !== undefined)
    check(b.expectedManage === manage, 409, '项目角色已变化，请重新确认授权范围')
  const result = new Set<AgentScope>([...presetScopes(b.preset, manage), ...b.extras])
  if (result.has('files:revise'))
    check(
      b.preset !== 'read' && result.has('files:read'),
      400,
      '发布新版需允许读取文件并使用任务处理权限',
    )
  if (result.has('documents:propose'))
    check(
      b.preset !== 'read' && result.has('documents:read'),
      400,
      '文档提案需允许读取文档并使用任务处理权限',
    )
  return [...result]
}
function credential() {
  const token = 'orb_' + randomBytes(32).toString('base64url')
  return { token, hash: digest(token), hint: randomBytes(4).toString('hex') }
}

export async function createGrant(
  c: DB,
  p: number,
  uid: number,
  input: z.infer<typeof issue>,
  manage: boolean,
  device = false,
) {
  const scopes = scopeSet(input, manage)
  const elevated = manage && (scopes.includes('tasks:assign') || scopes.includes('files:revise'))
  const { token, hash, hint } = credential()
  const grant = await one(
    c,
    `INSERT INTO agent_grants(project,uid,name,preset,scopes,owner_scope,fingerprint,hint,expires,device_issued)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,clock_timestamp()+make_interval(days=>$9),$10) RETURNING ${fields}`,
    [p, uid, input.name, input.preset, scopes, elevated, hash, hint, input.days, device],
  )
  return { grant, token }
}

export function grants(ctx: Context) {
  const { app, db } = ctx
  const base = '/api/projects/:p/agents'
  app.get(base, async (req) => {
    const p = param(req),
      uid = req.user.id
    const project = await member(db, p, uid)
    const list = await many(
      db,
      'SELECT ' + fields + ' FROM agent_grants WHERE project=$1 AND uid=$2 ORDER BY id DESC',
      p,
      uid,
    )
    return { grants: list, manage: project.manage, archived: !!project.archived }
  })
  for (const action of ['create', 'rotate', 'revoke'] as const) {
    app.post(base + (action === 'create' ? '' : '/:agent/' + action), async (req) => {
      const p = param(req),
        uid = req.user.id,
        agent = action === 'create' ? 0 : param(req, 'agent')
      const event = projectEvent(
        req,
        p,
        { create: '创建 Agent 授权', rotate: '轮换 Agent 授权', revoke: '撤销 Agent 授权' }[action],
        agent,
        'agent',
      )
      const result = await change(ctx, event, async (c) => {
        throttle(req, 'agent-' + action, uid, 20)
        const input =
          action === 'revoke'
            ? { days: 0 }
            : action === 'create'
              ? issue.parse(req.body)
              : options.parse(req.body)
        if (action !== 'revoke') await reauthenticate(c, req, input)
        check((await identity(c, req.sid, true)).id === uid, 401)
        await one(c, 'SELECT id FROM projects WHERE id=$1 FOR UPDATE', [p])
        const project = await member(c, p, uid)
        if (action === 'revoke') {
          await one(
            c,
            'UPDATE agent_grants SET revoked=coalesce(revoked,now()) WHERE project=$1 AND uid=$2 AND id=$3 RETURNING id',
            [p, uid, agent],
          )
          return { ok: true }
        }
        check(!project.archived, 409, '已归档的项目只能撤销授权')
        if (action === 'rotate') {
          const { token, hash, hint } = credential()
          const [grant] = await many(
            c,
            `UPDATE agent_grants SET fingerprint=$4,hint=$5,device_issued=false,rotated=now(),expires=now()+make_interval(days=>$6)
             WHERE project=$1 AND uid=$2 AND id=$3 AND revoked IS NULL AND expires>now() RETURNING ${fields}`,
            p,
            uid,
            agent,
            hash,
            hint,
            input.days,
          )
          check(grant, 409, '授权已失效，请重新创建')
          return { grant, token }
        }
        const { grant, token } = await createGrant(c, p, uid, issue.parse(req.body), project.manage)
        event.target = grant.id
        return { grant, token }
      })
      if (agent) ctx.disconnectAgent(agent)
      return result
    })
  }
}
