import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import {
  deepSeekService,
  type AdminData,
  type Settings,
  type ModelEntry,
  type Connection,
  type Catalog,
  type PiFeatures,
  type Mode,
} from '@orbit/contracts'
import { one, many, check, type DB, Problem } from '../db.ts'
import { baseURL, trustedHosts } from './network.ts'

export const forced = () => process.env.PI_FORCE_OFF === '1'
export const keyReady = () => Buffer.from(process.env.PI_MASTER_KEY || '', 'base64').length === 32
function master() {
  check(keyReady(), 503, '未配置有效的服务端主密钥')
  return Buffer.from(process.env.PI_MASTER_KEY!, 'base64')
}
export function seal(secret: string, connection: number, project: number) {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', master(), iv)
  cipher.setAAD(Buffer.from('orbit:' + project + ':' + connection))
  const data = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()])
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64')
}
function decrypt(secret: string, connection: number, project: number) {
  try {
    const data = Buffer.from(secret, 'base64')
    const cipher = createDecipheriv('aes-256-gcm', master(), data.subarray(0, 12))
    cipher.setAAD(Buffer.from('orbit:' + project + ':' + connection))
    cipher.setAuthTag(data.subarray(12, 28))
    return Buffer.concat([cipher.update(data.subarray(28)), cipher.final()]).toString('utf8')
  } catch {
    throw new Problem(503, '密钥无法读取，请联系项目管理员')
  }
}

export type Policy = { mode: Mode; allowedHosts: string[] | null; forced: boolean; keyReady: boolean }
export async function policy(db: DB, lock = false): Promise<Policy> {
  const row = await one(
    db,
    'SELECT mode,allowed_hosts AS "allowedHosts" FROM ai_settings' + (lock ? ' FOR SHARE' : ''),
  )
  return {
    mode: row.mode === 'live' ? 'live' : 'off',
    allowedHosts: row.allowedHosts,
    forced: forced(),
    keyReady: keyReady(),
  }
}
export function requireService(current: Policy) {
  check(!current.forced && current.mode === 'live', 503, '平台已关闭 Pi')
  check(current.keyReady, 503, '服务端主密钥不可用，请联系部署者')
}
export async function settings(db: DB, p: number): Promise<Settings> {
  return one(db, 'SELECT mode,"defaultModel",selectable,skills FROM project_pi WHERE project=$1', [p])
}
export const adminOnly = async (db: DB, uid: number) =>
  check(
    (await one(db, 'SELECT admin AND NOT disabled AS admin FROM users WHERE id=$1', [uid])).admin,
    403,
    '需要平台管理员权限',
  )

function destination(m: ModelEntry, c: Connection) {
  return m.protocol === 'openai-completions' ? c.chat : c.messages
}

function features(
  url: string,
  model: ModelEntry,
  thinking: boolean | null,
  webSearch: boolean | null,
): PiFeatures | undefined {
  return deepSeekService(url, model.protocol, model.upstream)
    ? { thinking: thinking ?? true, webSearch: webSearch ?? true }
    : undefined
}

async function projectModels(db: DB, p: number) {
  const connections: Connection[] = await many(
    db,
    `SELECT id,name,chat,messages,enabled,secret IS NOT NULL AS configured FROM ai_connections c
      WHERE c.project=$1 AND EXISTS(SELECT FROM ai_models m WHERE m.project=$1 AND m.connection=c.id) ORDER BY id`,
    p,
  )
  const records = await many(
    db,
    `SELECT id,name,upstream,connection,enabled,protocol,capabilities,revision,receiver_revision AS "receiverRevision",
    tested,failure,thinking,web_search FROM ai_models WHERE project=$1 ORDER BY id`,
    p,
  )
  const models: ModelEntry[] = records.map(({ thinking, web_search, ...record }) => {
    const model = record as ModelEntry
    const connection = connections.find((c) => c.id === model.connection)
    if (connection)
      model.features = features(destination(model, connection), model, thinking, web_search)
    return model
  })
  return { models, connections }
}

// A generic text test is not a vision test. A tested result overrides the
// documented capability of the official Flash family, never a display name.
export function supportsImages(
  url: string,
  protocol: ModelEntry['protocol'],
  upstream: string,
  capabilities: ModelEntry['capabilities'],
) {
  return (
    !!capabilities?.stream &&
    (capabilities.vision ?? (deepSeekService(url, protocol, upstream) && upstream !== 'deepseek-v4-pro'))
  )
}

function available(data: Awaited<ReturnType<typeof projectModels>>, current: Policy) {
  const list: Catalog['models'] = []
  if (!current.keyReady) return list
  for (const m of data.models) {
    const c = data.connections.find((c) => c.id === m.connection)
    if (!c?.enabled || !c.configured || !m.enabled || !m.capabilities?.basic) continue
    let url: string
    try {
      url = baseURL(destination(m, c), current.allowedHosts)
      if (!url) continue
    } catch (error) {
      if (error instanceof Problem) continue
      throw error
    }
    list.push({
      id: m.id,
      name: m.name,
      upstream: m.upstream,
      provider: new URL(url).host,
      destination: url,
      revision: m.receiverRevision,
      protocol: m.protocol,
      tools: m.capabilities.tools && m.capabilities.stream,
      vision: supportsImages(url, m.protocol, m.upstream, m.capabilities) || undefined,
      features: m.features,
    })
  }
  return list
}

export async function config(db: DB, p: number, archived: boolean): Promise<AdminData> {
  const current = await policy(db)
  const data = await projectModels(db, p)
  return {
    ...data,
    settings: await settings(db, p),
    archived,
    keyReady: current.keyReady,
    forced: current.forced,
    policy: current.mode,
    trustedHosts: trustedHosts().filter(
      (h) => !current.allowedHosts || current.allowedHosts.includes(h),
    ),
    availableModels: available(data, current).map((m) => m.id),
  }
}

export async function consent(
  db: DB,
  p: number,
  uid: number,
): Promise<Pick<Catalog, 'lastReceiver' | 'lastScope'>> {
  const [row] = await many(
    db,
    'SELECT receiver AS "lastReceiver",scope AS "lastScope" FROM pi_receivers WHERE project=$1 AND uid=$2',
    p,
    uid,
  )
  return row ?? {}
}

export async function catalog(
  db: DB,
  p: number,
  uid: number,
  project: { access_epoch: number; epoch: number; manage: boolean; archived: unknown },
): Promise<Catalog> {
  const current = await policy(db)
  const s = await settings(db, p)
  const result: Catalog = {
    ...s,
    models: [],
    reason: '',
    manage: project.manage,
    accessEpoch: project.access_epoch,
    projectEpoch: project.epoch,
    ...(await consent(db, p, uid)),
  }
  if (project.archived) result.reason = '项目已归档，仅可查看'
  else if (s.mode === 'off') result.reason = '本项目尚未启用 Pi'
  else if (current.mode === 'off' || current.forced) result.reason = '平台已关闭 Pi'
  else if (!current.keyReady) result.reason = 'Pi 暂不可用，请联系项目管理员'
  else {
    const models = available(await projectModels(db, p), current)
    result.models = models.filter((m) => s.selectable || m.id === s.defaultModel)
    if (!result.models.length) result.reason = '暂无可用模型'
  }
  if (result.reason) result.mode = 'off'
  return result
}

export type Target = {
  id: number
  project: number
  revision: number
  receiverRevision: number
  connection: number
  name: string
  protocol: ModelEntry['protocol']
  upstream: string
  baseUrl: string
  apiKey: string
  stream: boolean
  tools?: boolean
  vision?: boolean
  features?: PiFeatures
  contextWindow: number
  maxTokens: number
}
export async function target(db: DB, p: number, id: number, test = false): Promise<Target> {
  const row = await one(
    db,
    `SELECT m.id,m.revision,m.receiver_revision,m.connection,m.name,m.protocol,m.upstream,m.capabilities,
    m.thinking,m.web_search,c.chat,c.messages,c.secret,s.allowed_hosts FROM ai_models m
    JOIN ai_connections c ON c.project=m.project AND c.id=m.connection CROSS JOIN ai_settings s
    WHERE m.project=$1 AND m.id=$2 AND m.enabled AND c.enabled`,
    [p, id],
  )
  check(row.secret, 400, '模型缺少密钥')
  check(test || row.capabilities?.basic, 400, '模型尚未通过基础测试')
  const url = baseURL(row.protocol === 'openai-completions' ? row.chat : row.messages, row.allowed_hosts)
  check(url, 400, '缺少对应协议地址')
  return {
    id,
    project: p,
    stream: !!row.capabilities?.stream,
    tools: !!row.capabilities?.tools,
    vision: supportsImages(url, row.protocol, row.upstream, row.capabilities),
    features: features(url, row, row.thinking, row.web_search),
    contextWindow: Number(process.env.PI_CONTEXT_WINDOW) || 64000,
    maxTokens: Number(process.env.PI_OUTPUT_TOKENS) || 8192,
    revision: row.revision,
    receiverRevision: row.receiver_revision,
    connection: row.connection,
    name: row.name,
    protocol: row.protocol,
    upstream: row.upstream,
    baseUrl: url,
    apiKey: decrypt(row.secret, row.connection, p),
  }
}
