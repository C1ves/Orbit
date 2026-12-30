import type { FastifyRequest } from 'fastify'
import type { Context } from '../context.ts'
import { transaction, type DB } from '../db.ts'
import { audit, onFailure } from '../security/audit.ts'

export function projectEvent(
  req: FastifyRequest,
  p: number,
  action: string,
  target = p,
  entity = 'project',
  details: Record<string, number | boolean | null> = {},
) {
  return {
    actor: req.user.id,
    requestId: req.id,
    entity,
    target,
    action,
    details: { ...details, project: p },
  }
}

// Success is committed with the state change. A denied request never appears
// in another team's project log, even if a guessed project ID happened to exist.
export async function change<T>(
  ctx: Context,
  entry: ReturnType<typeof projectEvent>,
  run: (c: DB) => Promise<T>,
) {
  const result = await onFailure(ctx.db, entry, () =>
    transaction(ctx.db, async (c) => {
      const value = await run(c)
      await audit(c, entry)
      return value
    }),
  )
  if (entry.entity === 'membership' || entry.entity === 'project')
    ctx.notifyProfiles(entry.details.project)
  else ctx.notify(entry.details.project)
  return result
}
