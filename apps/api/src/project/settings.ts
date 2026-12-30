import { z } from 'zod'
import { id, member, name, param, writeMember, type Context } from '../context.ts'
import { one, check, many } from '../db.ts'
import { usage } from '../files/usage.ts'
import { projectLimits, uploadLimits } from '../files/storage.ts'
import { MiB } from '@orbit/contracts'
import { change, projectEvent } from './audit.ts'

const timezones = new Set(['UTC', ...Intl.supportedValuesOf('timeZone')])
const sizeMiB = z.number().int().positive().nullable()
const uploadLimit = z.strictObject({ expectedMiB: sizeMiB, limitMiB: sizeMiB })
const schema = z
  .object({ name, timezone: z.string().refine((zone) => timezones.has(zone)), version: id })
  .strict()

export function projectSettings(ctx: Context) {
  const { app, db } = ctx
  const base = '/api/projects/:p'
  app.patch(base, async (req) => {
    const p = param(req),
      b = schema.parse(req.body)
    return change(ctx, projectEvent(req, p, '修改项目信息'), async (c) => {
      const project = await writeMember(c, p, req.user.id, 'manage', req.sid)
      check(project.version === b.version, 409, '项目信息已更新，请重新核对')
      const result = await one(
        c,
        'UPDATE projects SET name=$2,timezone=$3,version=version+1 WHERE id=$1 RETURNING id,version',
        [p, b.name, b.timezone],
      )
      // A metadata edit must not silently cancel a pending ownership change.
      // Open confirmation panels still fail their old project version check.
      await c.query("UPDATE handovers SET version=$2 WHERE project=$1 AND status='pending'", [
        p,
        result.version,
      ])
      return result
    })
  })
  app.post(base + '/upload-limit', async (req) => {
    const p = param(req)
    const { expectedMiB, limitMiB } = uploadLimit.parse(req.body)
    const event = projectEvent(req, p, '调整单文件上限', p, 'project', { expectedMiB, limitMiB })
    const result = await change(ctx, event, async (c) => {
      await writeMember(c, p, req.user.id, 'manage', req.sid)
      const { quota, uploadLimitMiB } = uploadLimits(await projectLimits(c, p))
      check(uploadLimitMiB === expectedMiB, 409, '单文件上限已变化，请刷新后重试')
      check(
        limitMiB === null || limitMiB <= Math.floor(quota / MiB),
        400,
        '单文件上限不能超过项目总容量',
      )
      await c.query('UPDATE projects SET upload_limit_mib=$2 WHERE id=$1', [p, limitMiB])
      return { uploadLimitMiB: limitMiB }
    })
    ctx.notifyFiles(p)
    return result
  })
  app.get(base + '/activity', async (req) => {
    const p = param(req)
    await member(db, p, req.user.id, 'manage')
    const { before } = z
      .object({ before: z.coerce.number().int().positive().optional() })
      .parse(req.query)
    const stats = await usage(db, p)
    const events = await many(
      db,
      `SELECT id,created,actor,action,entity,target,result FROM platform_audit
      WHERE details->>'project'=$1 AND result='成功' AND ($2::bigint IS NULL OR id<$2)
      ORDER BY id DESC LIMIT 31`,
      String(p),
      before,
    )
    await member(db, p, req.user.id, 'manage')
    return {
      ...stats,
      events: events.slice(0, 30),
      next: events.length > 30 ? Number(events[29].id) : null,
    }
  })
}
