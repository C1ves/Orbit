import { z } from 'zod'
import { protocols, skills, deepSeekService, type Skill } from '@orbit/contracts'
import { type Context, id, member, param } from '../context.ts'
import { check, many, one, transaction, Problem, type DB } from '../db.ts'
import { audit, onFailure } from '../security/audit.ts'
import { authorizeModelChange, modelEvent } from './modelAudit.ts'
import { config, seal, settings, target, requireService, type Policy } from './config.ts'
import { baseURL } from './network.ts'
import { invalidate, type Invalidation } from './activeRuns.ts'

const secret = z
  .string()
  .trim()
  .min(1)
  .max(2000)
  .regex(/^[!-~]+$/)
const label = z
  .string()
  .trim()
  .max(180)
  .regex(/^[^\p{Cc}\p{Bidi_Control}]*$/u)
const form = z.strictObject({
  id: id.optional(),
  revision: id.optional(),
  reuse: id.optional(),
  upstream: label.min(1),
  name: label.optional(),
  protocol: z.enum(Object.keys(protocols) as [keyof typeof protocols]),
  url: z.string().max(400),
  secret: secret.optional(),
  disableProject: z.boolean().optional(),
  thinking: z.boolean().optional(),
  webSearch: z.boolean().optional(),
})
const group = z.strictObject({
  connection: id,
  models: z.array(id).min(1),
  revisions: z.array(id).min(1),
  disableProject: z.boolean().optional(),
})
const preferences = z
  .strictObject({
    mode: z.enum(['off', 'live']),
    defaultModel: id.nullable(),
    expectedDefaultModel: id.nullable(),
    expectedModelRevision: id,
    selectable: z.boolean(),
    skill: z.strictObject({
      name: z.enum(Object.keys(skills) as [Skill, ...Skill[]]),
      enabled: z.boolean(),
    }),
  })
  .partial()

type Write = (
  db: DB,
  p: number,
  raw: unknown,
  current: Policy,
) => Promise<{
  saved: { id?: number | null; revision?: number }
  details: Record<string, unknown>
  affected?: Invalidation
}>

// A credential reset or a disabled default must not silently reroute work.
async function protectDefault(db: DB, p: number, ids: number[], disable?: boolean) {
  const s = await settings(db, p)
  if (s.mode === 'off' || !s.defaultModel || !ids.includes(s.defaultModel)) return false
  check(disable, 409, '请先指定其他默认模型，或确认同步关闭本项目 Pi')
  await db.query("UPDATE project_pi SET mode='off' WHERE project=$1", [p])
  return true
}

const saveModel: Write = async (db, p, raw, current) => {
  const b = form.parse(raw)
  const url = baseURL(b.url, current.allowedHosts)
  const chat = b.protocol === 'openai-completions'
  check(url, 400, '请填写接口地址')
  check(!b.id || !b.reuse, 400, '编辑模型时不能指定其他连接')
  check(chat || !url.endsWith('/v1'), 400, 'Messages 地址请移除末尾的 /v1')
  const official = deepSeekService(url, b.protocol, b.upstream)
  check(official || (b.thinking == null && b.webSearch == null), 400, '该服务不支持 DeepSeek 选项')
  const old = b.id
    ? await one(db, 'SELECT * FROM ai_models WHERE project=$1 AND id=$2 FOR UPDATE', [p, b.id])
    : undefined
  check(!old || b.revision === old.revision, 409, '模型已更新，请刷新后重试')
  let connection = old?.connection ?? b.reuse
  if (b.secret) {
    connection = (
      await one(
        db,
        'INSERT INTO ai_connections(project,name,chat,messages,enabled) VALUES($1,$2,$3,$4,true) RETURNING id',
        [p, new URL(url).host, chat ? url : '', chat ? '' : url],
      )
    ).id
    await db.query('UPDATE ai_connections SET secret=$3 WHERE project=$1 AND id=$2', [
      p,
      connection,
      seal(b.secret, connection, p),
    ])
  } else {
    check(connection, 400, '请填写 API Key')
    const c = await one(
      db,
      `SELECT c.*,EXISTS(SELECT FROM ai_models m WHERE m.project=$1 AND m.connection=c.id AND m.protocol=$3) AS compatible
       FROM ai_connections c WHERE c.project=$1 AND c.id=$2 FOR SHARE`,
      [p, connection, b.protocol],
    )
    check(
      c.enabled &&
        c.secret &&
        c.compatible &&
        (!old || old.protocol === b.protocol) &&
        url === (chat ? c.chat : c.messages),
      400,
      '接收地址或协议已改变，请填写新密钥',
    )
  }
  const thinking = official ? (b.thinking ?? old?.thinking ?? true) : null
  const webSearch = official ? (b.webSearch ?? old?.web_search ?? true) : null
  const args = [p, connection, b.name || b.upstream, b.upstream, b.protocol, thinking, webSearch]
  const details = { connection, credentialsChanged: !!b.secret, thinking, webSearch }
  if (!old) {
    const saved = await one(
      db,
      `INSERT INTO ai_models(project,connection,name,upstream,protocol,thinking,web_search,enabled)
       VALUES($1,$2,$3,$4,$5,$6,$7,true) RETURNING id,revision`,
      args,
    )
    return { saved, details: { ...details, created: true } }
  }
  const changed =
    old.connection !== connection || old.upstream !== b.upstream || old.protocol !== b.protocol
  const disabled = changed && (await protectDefault(db, p, [old.id], b.disableProject))
  const saved = await one(
    db,
    `UPDATE ai_models SET connection=$2,name=$3,upstream=$4,protocol=$5,thinking=$6,web_search=$7,
     revision=revision+1,receiver_revision=CASE WHEN $9 THEN revision+1 ELSE receiver_revision END,
     capabilities=CASE WHEN NOT $9 THEN capabilities END,tested=CASE WHEN NOT $9 THEN tested END,
     failure=CASE WHEN NOT $9 THEN failure END WHERE project=$1 AND id=$8 RETURNING id,revision`,
    [...args, b.id, changed],
  )
  if (old.connection !== connection)
    await db.query(
      `UPDATE ai_connections SET secret=NULL,enabled=false WHERE project=$1 AND id=$2
     AND NOT EXISTS(SELECT FROM ai_models WHERE project=$1 AND connection=$2)`,
      [p, old.connection],
    )
  return {
    saved,
    details: {
      ...details,
      previousConnection: old.connection,
      revision: saved.revision,
      recipientChanged: changed,
      disabled,
    },
    affected: disabled ? {} : changed ? { model: old.id } : undefined,
  }
}

function credentials(clear: boolean): Write {
  return async (db, p, raw, current) => {
    const b = clear ? group.parse(raw) : group.extend({ secret }).parse(raw)
    const records = await many(
      db,
      'SELECT id,revision FROM ai_models WHERE project=$1 AND connection=$2 ORDER BY id FOR UPDATE',
      p,
      b.connection,
    )
    check(
      records.length &&
        records.length === b.models.length &&
        records.length === b.revisions.length &&
        records.every((m, i) => m.id === b.models[i] && m.revision === b.revisions[i]),
      409,
      '共用模型发生变化，请刷新后核对',
    )
    const disabled = await protectDefault(db, p, b.models, b.disableProject)
    let encrypted: string | null = null
    if (!clear && 'secret' in b) {
      const c = await one(
        db,
        'SELECT chat,messages FROM ai_connections WHERE project=$1 AND id=$2 FOR UPDATE',
        [p, b.connection],
      )
      check(baseURL(c.chat || c.messages, current.allowedHosts), 400, '请检查模型接收地址')
      encrypted = seal(secret.parse(b.secret), b.connection, p)
    }
    await db.query('UPDATE ai_connections SET secret=$3 WHERE project=$1 AND id=$2', [
      p,
      b.connection,
      encrypted,
    ])
    await db.query(
      `UPDATE ai_models SET revision=revision+1,receiver_revision=revision+1,capabilities=NULL,tested=NULL,failure=NULL
       WHERE project=$1 AND connection=$2`,
      [p, b.connection],
    )
    return {
      saved: { id: b.connection },
      details: { affected: records.length, cleared: clear, disabled },
      affected: disabled ? {} : { connection: b.connection },
    }
  }
}

const enable: Write = async (db, p, raw) => {
  const b = z
    .strictObject({ id, enabled: z.boolean(), revision: id, disableProject: z.boolean().optional() })
    .parse(raw)
  const disabled = !b.enabled && (await protectDefault(db, p, [b.id], b.disableProject))
  const [saved] = await many(
    db,
    'UPDATE ai_models SET enabled=$3,revision=revision+1 WHERE project=$1 AND id=$2 AND revision=$4 RETURNING id,revision',
    p,
    b.id,
    b.enabled,
    b.revision,
  )
  check(saved, 409, '模型已更新，请刷新后重试')
  return { saved, details: { enabled: b.enabled, disabled }, affected: disabled ? {} : { model: b.id } }
}

const patch: Write = async (db, p, raw, current) => {
  const { expectedDefaultModel, expectedModelRevision, ...b } = preferences.parse(raw)
  check(Object.keys(b).length === 1, 400, '每次只修改一个设置')
  check(
    expectedDefaultModel === undefined || b.defaultModel !== undefined || b.mode === 'live',
    400,
    '请检查默认模型',
  )
  check(
    expectedModelRevision === undefined || b.defaultModel || b.mode === 'live',
    400,
    '请检查模型版本',
  )
  const s = await settings(db, p)
  check(
    expectedDefaultModel === undefined || s.defaultModel === expectedDefaultModel,
    409,
    '默认模型已更改，请刷新后重试',
  )
  async function checkedDefault(id: number) {
    const selected = await target(db, p, id)
    check(
      expectedModelRevision === undefined || expectedModelRevision === selected.revision,
      409,
      '模型已更改，请核对接收方',
    )
  }
  let details: Record<string, unknown>
  let affected: Invalidation | undefined
  if (b.mode) {
    if (b.mode === 'live') {
      requireService(current)
      check(s.defaultModel, 409, '请先选择通过测试的默认模型')
      await checkedDefault(s.defaultModel)
    }
    await db.query('UPDATE project_pi SET mode=$2 WHERE project=$1', [p, b.mode])
    details = { live: b.mode === 'live' }
    if (b.mode === 'off') affected = { chatOnly: true }
  } else if (b.defaultModel !== undefined) {
    check(b.defaultModel || s.mode === 'off', 409, '请先关闭本项目 Pi')
    if (b.defaultModel) await checkedDefault(b.defaultModel)
    await db.query('UPDATE project_pi SET "defaultModel"=$2 WHERE project=$1', [p, b.defaultModel])
    details = { previousModel: s.defaultModel, defaultModel: b.defaultModel }
    if (!s.selectable && s.defaultModel && s.defaultModel !== b.defaultModel)
      affected = { model: s.defaultModel, chatOnly: true }
  } else if (b.selectable !== undefined) {
    await db.query('UPDATE project_pi SET selectable=$2 WHERE project=$1', [p, b.selectable])
    details = { selectable: b.selectable }
    if (!b.selectable) affected = { chatOnly: true, exceptModel: s.defaultModel ?? undefined }
  } else {
    check(b.skill, 400, '请选择技能')
    const list = new Set(s.skills)
    if (b.skill.enabled) list.add(b.skill.name)
    else list.delete(b.skill.name)
    await db.query('UPDATE project_pi SET skills=$2 WHERE project=$1', [p, [...list]])
    details = { enabled: b.skill.enabled, skillId: Object.keys(skills).indexOf(b.skill.name) + 1 }
    if (!b.skill.enabled) affected = { chatOnly: true }
  }
  return { saved: { id: b.defaultModel }, details, affected }
}

export function manage(ctx: Context, base: string) {
  const { app, db } = ctx
  app.get(base, async (req) => {
    const p = param(req),
      project = await member(db, p, req.user.id, 'manage')
    const result = await config(db, p, !!project.archived)
    await member(db, p, req.user.id, 'manage')
    return result
  })
  const actions = {
    model: ['保存模型', saveModel, 'id'],
    rotate: ['更换共用密钥', credentials(false), 'connection'],
    clear: ['清除模型密钥', credentials(true), 'connection'],
    enable: ['模型启停', enable, 'id'],
    settings: ['项目助手设置', patch, 'defaultModel'],
  } as const
  for (const [path, [label, save, field]] of Object.entries(actions))
    app.post(base + '/' + path, async (req) => {
      const p = param(req),
        entry = modelEvent(req, label, p, field)
      try {
        const { saved, affected } = await onFailure(db, entry, () =>
          transaction(db, async (c) => {
            const current = await authorizeModelChange(c, req, p)
            const result = await save(c, p, req.body, current)
            await audit(c, {
              ...entry,
              target: result.saved.id ?? undefined,
              details: { project: p, ...result.details },
            })
            return result
          }),
        )
        invalidate(ctx, p, affected)
        return saved
      } catch (error) {
        if (path === 'model' && (error as { code?: string })?.code === '23505')
          throw new Problem(409, '此连接下已有相同协议和模型 ID。请编辑已有模型，或更换模型 ID。')
        throw error
      }
    })
}
