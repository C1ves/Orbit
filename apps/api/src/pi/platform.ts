import { z } from 'zod'
import type { Context } from '../context.ts'
import { one, transaction, check } from '../db.ts'
import { audit, onFailure } from '../security/audit.ts'
import { authorizeModelChange, modelEvent } from './modelAudit.ts'
import { adminOnly, policy } from './config.ts'
import { trustedHosts } from './network.ts'
import { metrics } from './metrics.ts'
import { manage } from './manage.ts'
import { testModel } from './testModel.ts'
import { invalidate } from './activeRuns.ts'

const change = z.union([
  z.strictObject({ mode: z.enum(['off', 'live']) }),
  z.strictObject({ allowedHosts: z.array(z.string().trim().min(1).max(256)).max(128).nullable() }),
])

// The legacy singleton stores the deployment-wide ceiling, never credentials
// or defaults for new projects. Read PI_MODE once on a fresh installation.
export function platform(ctx: Context) {
  const { app, db } = ctx
  app.addHook('onReady', async () => {
    const initial = process.env.PI_MODE?.trim() || 'live'
    await db.query('UPDATE ai_settings SET mode=$1 WHERE mode IS NULL', [
      initial === 'live' ? 'live' : 'off',
    ])
  })
  app.get('/api/admin', async (req) => {
    await adminOnly(db, req.user.id)
    const counts = await one(
      db,
      `SELECT count(*) FILTER(WHERE mode='live')::int AS "enabledProjects",
       count(*) FILTER(WHERE EXISTS(SELECT FROM ai_models m WHERE m.project=s.project))::int AS "configuredProjects"
       FROM project_pi s JOIN projects p ON p.id=s.project WHERE p.deleted_at IS NULL`,
    )
    return { ...counts, ...(await policy(db)), trustedHosts: trustedHosts() }
  })
  app.post('/api/admin/settings', async (req) => {
    const entry = modelEvent(req, '平台 Pi 策略', undefined, 'defaultModel')
    const updated = await onFailure(db, entry, () =>
      transaction(db, async (c) => {
        await authorizeModelChange(c, req)
        const b = change.parse(req.body)
        await c.query('SELECT singleton FROM ai_settings FOR UPDATE')
        const prior = await policy(c)
        if ('mode' in b) {
          check(!prior.forced || b.mode === 'off', 403, '部署者已强制关闭助手')
          await c.query('UPDATE ai_settings SET mode=$1', [b.mode])
        } else {
          const trusted = trustedHosts()
          check(
            !b.allowedHosts || b.allowedHosts.every((h) => trusted.includes(h)),
            400,
            '仅能选择部署者允许的主机',
          )
          await c.query('UPDATE ai_settings SET allowed_hosts=$1', [
            b.allowedHosts ? [...new Set(b.allowedHosts)] : null,
          ])
        }
        const current = await policy(c)
        await audit(c, {
          ...entry,
          details: {
            live: current.mode === 'live',
            restricted: current.allowedHosts !== null,
            permitted: current.allowedHosts?.length ?? null,
          },
        })
        return current
      }),
    )
    invalidate(
      ctx,
      undefined,
      updated.mode === 'off' || updated.forced
        ? {}
        : updated.allowedHosts
          ? { allowedHosts: updated.allowedHosts }
          : undefined,
    )
    return { mode: updated.mode, allowedHosts: updated.allowedHosts }
  })
  const base = '/api/projects/:p/assistant/manage'
  metrics(ctx, base)
  manage(ctx, base)
  testModel(ctx, base)
}
