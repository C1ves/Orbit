import { z } from 'zod'
import type { FastifyRequest } from 'fastify'
import type { OpsPage, OpsWindow } from '@orbit/contracts'
import { identity, type Context } from '../context.ts'
import { check, one, transaction, type DB } from '../db.ts'
import { audit } from '../security/audit.ts'

const positive = z.coerce.number().int().positive().max(2147483647)
const filters = z.object({
  range: z.enum(['today', '7d', '30d']).default('7d'),
  day: z.iso.date().optional(),
  period: z.enum(['24h', '7d', 'custom']).optional(),
  from: z.iso.datetime({ offset: true }).optional(),
  to: z.iso.datetime({ offset: true }).optional(),
  page: positive.max(1000000).default(1),
  size: positive.max(100).default(20),
  q: z.string().trim().max(160).default(''),
  role: z.enum(['admin', 'member', 'registered', 'reserved']).optional(),
  status: z
    .enum(['active', 'disabled', 'pending', 'temporary', 'archived', 'open', 'expired', 'revoked'])
    .optional(),
  online: z.enum(['0', '1']).optional(),
  activity: z.enum(['today', 'active']).optional(),
  owner: positive.optional(),
  sort: z.enum(['activity', 'bytes', 'created']).default('activity'),
  metric: z.enum(['tasks', 'done', 'docs', 'canvases', 'files']).optional(),
  uid: positive.optional(),
  agent: positive.optional(),
  project: positive.optional(),
  failed: z.enum(['1', '0']).optional(),
  result: z.enum(['ok', 'error']).optional(),
})
type Filter = z.infer<typeof filters>
export type Scope = { db: DB; uid: number; filter: Filter; window: OpsWindow }
export const timezone = 'Asia/Shanghai'
const dayMs = 86400000
async function windowAt(db: DB, f: Filter, audit: boolean): Promise<OpsWindow> {
  // One clock and one database snapshot for counts, data and trend buckets.
  const { at, midnight } = await one(
    db,
    "SELECT now() AS at, date_trunc('day',now() AT TIME ZONE 'Asia/Shanghai') AT TIME ZONE 'Asia/Shanghai' AS midnight",
  )
  const days = f.range === 'today' ? 1 : f.range === '7d' ? 7 : 30
  let from = new Date(midnight.getTime() - (days - 1) * dayMs)
  let to = new Date(at.getTime() + 1)
  if (f.day) {
    from = new Date(f.day + 'T00:00:00+08:00')
    check(from <= at, 400, '不能选择未来日期')
    to = new Date(Math.min(to.getTime(), from.getTime() + dayMs))
  } else if (audit && f.period) {
    if (f.period === 'custom') {
      check(f.from && f.to, 400, '请检查日期范围')
      from = new Date(f.from)
      to = new Date(f.to)
      check(to > from && to.getTime() - from.getTime() <= 366 * dayMs, 400, '请检查日期范围')
    } else from = new Date(at.getTime() - (f.period === '24h' ? 1 : 7) * dayMs)
  }
  return {
    range: f.range,
    timezone,
    at: at.toISOString(),
    from: from.toISOString(),
    to: to.toISOString(),
  }
}

export function readOps(
  ctx: Context,
  path: string,
  load: (scope: Scope, req: FastifyRequest) => Promise<unknown>,
) {
  const auditRoute = path === 'audit'
  ctx.app.get('/api/admin/' + (auditRoute ? path : 'ops/' + path), async (req) => {
    if (!req.admin) {
      await audit(ctx.db, {
        actor: req.user.id,
        action: '读取平台运营信息',
        requestId: req.id,
        result: '拒绝',
        reason: '角色不匹配',
      })
      check(false, 403, '需要平台管理员权限')
    }
    const filter = filters.parse(
      Object.fromEntries(
        Object.entries(req.query as Record<string, unknown>).filter(([, v]) => v !== ''),
      ),
    )
    return transaction(ctx.db, async (db) => {
      await db.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ')
      const actor = await identity(db, req.sid, true)
      check(actor.admin && actor.id === req.user.id, 403, '需要平台管理员权限')
      const window = await windowAt(db, filter, auditRoute)
      return load({ db, uid: actor.id, filter, window }, req)
    })
  })
}

// Only fixed, local SQL fragments become criteria. All request values are
// parameters, including numeric IDs and literal search strings.
export class Criteria {
  args: unknown[] = []
  predicates: string[] = []
  value(value: unknown) {
    this.args.push(value)
    return '$' + this.args.length
  }
  where(test: string) {
    this.predicates.push(test)
  }
  search(q: string, ...fields: string[]) {
    if (!q) return
    const arg = this.value(q)
    this.where(
      '(' + fields.map((k) => 'strpos(lower(' + k + '::text),lower(' + arg + '))>0').join(' OR ') + ')',
    )
  }
  get sql() {
    return this.predicates.length ? 'WHERE ' + this.predicates.join(' AND ') : ''
  }
}

export async function page<T>(
  scope: Scope,
  query: string,
  criteria: Criteria,
  order: string,
): Promise<OpsPage<T>> {
  const { page, size } = scope.filter
  const data = await one(
    scope.db,
    'WITH filtered AS (SELECT * FROM (' +
      query +
      ') AS records ' +
      criteria.sql +
      ') ' +
      "SELECT (SELECT count(*)::int FROM filtered) AS total, (SELECT coalesce(json_agg(r),'[]') FROM (" +
      'SELECT * FROM filtered ORDER BY ' +
      order +
      ' LIMIT ' +
      criteria.value(size) +
      ' OFFSET ' +
      criteria.value((page - 1) * size) +
      ') AS r) AS rows',
    criteria.args,
  )
  return { ...scope.window, page, size, total: data.total, rows: data.rows }
}
