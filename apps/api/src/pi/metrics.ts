import { z } from 'zod'
import { member, param, type Context } from '../context.ts'
import { one, check, type DB } from '../db.ts'
import { adminOnly } from './config.ts'
import { safeOutcome } from './usage.ts'

const instant = z.iso.datetime({ offset: true }).optional()
const identifier = z.coerce.number().int().positive().max(2147483647).optional()
const filters = z.strictObject({
  period: z.enum(['24h', '7d', 'custom']).default('24h'),
  from: instant,
  to: instant,
  page: z.coerce.number().int().positive().max(100000000).default(1),
  result: z.enum(['ok', 'error', 'active', 'cancel']).optional(),
  type: z.enum(['test', 'live']).optional(),
})
const aggregate = filters.extend({ project: identifier })
const projectFilter = filters.extend({ model: identifier, call: identifier })
type Query = z.infer<typeof projectFilter> & { project?: number }
const failed = "result NOT IN ('成功','执行中','生成已取消')"
const results = {
  ok: "result='成功'",
  active: "result='执行中'",
  error: failed,
  cancel: "result='生成已取消'",
}
const totals = `count(*)::int count,count(*) FILTER(WHERE result='成功')::int success,
  count(*) FILTER(WHERE ${failed})::int errors,sum(tokens)::float8 tokens,round(avg(duration))::int duration,
  coalesce(sum(searches),0)::int searches`

async function usage(db: DB, f: Query, overview: boolean, p?: number) {
  const hourly = f.period === '24h'
  const args: unknown[] = []
  let bounds = `now()-interval '${hourly ? '24 hours' : '7 days'}' AS lo,now() AS hi`
  if (f.period === 'custom') {
    check(f.from && f.to, 400, '请检查日期范围')
    args.push(f.from, f.to)
    check(
      (await one(db, 'SELECT $1::timestamptz < $2::timestamptz AS valid', args)).valid,
      400,
      '请检查日期范围',
    )
    bounds = '$1::timestamptz AS lo,$2::timestamptz AS hi'
  }
  const conditions = ["mode='live'", 'created>=lo', 'created<hi']
  const project = p ?? f.project
  if (project) conditions.push('project=$' + args.push(project))
  if (f.project) conditions.push('project IN (SELECT id FROM projects WHERE deleted_at IS NULL)')
  if (f.model) conditions.push('model=$' + args.push(f.model))
  if (f.call) conditions.push('id=$' + args.push(f.call))
  if (f.type) conditions.push(f.type === 'test' ? "skill='test'" : "skill<>'test'")
  if (f.result) conditions.push(results[f.result])
  const query = `WITH bounds AS (SELECT ${bounds}),matching AS (
    SELECT id,CASE WHEN project IN (SELECT id FROM projects WHERE deleted_at IS NOT NULL)
      THEN NULL ELSE project END AS project,model,mode,skill,created,result,duration,tokens,searches
    FROM ai_calls CROSS JOIN bounds WHERE ${conditions.join(' AND ')}
  )`
  if (overview) {
    // Regular windows include empty intervals. Never generate an unbounded
    // calendar for an arbitrary custom request.
    const step = hourly ? '1 hour' : '24 hours'
    const unit = hourly ? 'hour' : 'day'
    const slots =
      f.period === 'custom'
        ? 'SELECT at FROM buckets'
        : `SELECT generate_series(date_trunc('${unit}',lo,'Asia/Shanghai'),
        hi - interval '1 microsecond',interval '${step}') AS at FROM bounds`
    const data = await one(
      db,
      `${query}, buckets AS (
       SELECT date_trunc('${unit}',created,'Asia/Shanghai') AS at,count(*)::int count,
         count(*) FILTER(WHERE ${failed})::int errors, sum(tokens)::float8 tokens,
         sum(searches)::int searches FROM matching GROUP BY 1),slots AS (${slots})
       SELECT ${totals},count(*) FILTER(WHERE result<>'执行中')::int finished,
       (SELECT coalesce(json_agg(json_build_object(
         'at',at,'from',greatest(at,lo),'to',least(at+interval '${step}',hi),
         'count',coalesce(b.count,0),'errors',coalesce(b.errors,0),'tokens',b.tokens,
         'searches',coalesce(b.searches,0)) ORDER BY at),'[]')
         FROM slots LEFT JOIN buckets b USING(at) CROSS JOIN bounds) AS trend
       ${
         p
           ? `,(SELECT coalesce(json_agg(recent),'[]') FROM (
         SELECT id,model,mode,skill,created,result,duration,tokens,searches FROM matching
         WHERE ${failed} ORDER BY created DESC,id DESC LIMIT 5) recent) AS failures`
           : ''
       }
       FROM matching`,
      args,
    )
    for (const row of data.failures ?? []) row.result = safeOutcome(row.result)
    return data
  }
  // Platform queries only see one aggregate per project. Unattributable
  // legacy records are grouped together and never appear in project lists.
  const details = p
    ? 'SELECT id,model,mode,skill,created,result,duration,tokens,searches FROM matching'
    : `SELECT project,${totals},count(*) FILTER(WHERE skill='test')::int tests,max(created) AS last
     FROM matching GROUP BY project`
  const data = await one(
    db,
    `${query}, details AS (${details})
    SELECT count(*)::int total,(SELECT coalesce(json_agg(page),'[]') FROM (
     SELECT * FROM details ORDER BY ${p ? 'created DESC,id DESC' : 'last DESC,project'}
     LIMIT 20 OFFSET $${args.push((f.page - 1) * 20)}) page) AS rows FROM details`,
    args,
  )
  if (p) for (const row of data.rows) row.result = safeOutcome(row.result)
  return data
}

export function metrics({ app, db }: Context, base: string) {
  for (const kind of ['overview', 'calls']) {
    app.get('/api/admin/' + kind, async (req) => {
      await adminOnly(db, req.user.id)
      return usage(db, aggregate.parse(req.query), kind === 'overview')
    })
    app.get(base + '/' + kind, async (req) => {
      const p = param(req)
      await member(db, p, req.user.id, 'manage')
      const result = await usage(db, projectFilter.parse(req.query), kind === 'overview', p)
      await member(db, p, req.user.id, 'manage')
      return result
    })
  }
}
