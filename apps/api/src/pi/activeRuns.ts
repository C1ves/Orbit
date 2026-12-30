import type { FastifyRequest } from 'fastify'
import type { Context } from '../context.ts'
import { Problem } from '../db.ts'
import type { Target } from './config.ts'

type Run = {
  project: number
  host: string
  model: number
  connection: number
  management: boolean
  stop: (reason: string) => void
}
const byServer = new WeakMap<Context, Set<Run>>()

export function trackRun(
  ctx: Context,
  req: FastifyRequest,
  t: Target,
  controller: AbortController,
  management: boolean,
  validate: () => Promise<void>,
) {
  const project = t.project
  let runs = byServer.get(ctx)
  if (!runs) byServer.set(ctx, (runs = new Set()))
  const stop = (reason: string) => controller.abort(new Problem(409, reason))
  const entry = {
    project,
    host: new URL(t.baseUrl).host,
    model: t.id,
    connection: t.connection,
    management,
    stop,
  }
  runs.add(entry)
  const clear = ctx.trackAccess(
    { uid: req.user.id, sid: req.sid, project, management, writing: true },
    () => stop('访问权限已变更，已停止请求'),
  )
  // The registry cancels on commit. Also guard expiration during a long
  // upstream response or a missed notification from a local recovery command.
  let checking = false
  const timer = setInterval(async () => {
    if (checking || controller.signal.aborted) return
    checking = true
    try {
      await validate()
    } catch {
      stop('授权已失效，已停止请求')
    } finally {
      checking = false
    }
  }, 10000)
  timer.unref()
  return () => {
    clearInterval(timer)
    clear()
    runs.delete(entry)
  }
}

export type Invalidation = {
  model?: number
  connection?: number
  chatOnly?: boolean
  exceptModel?: number
  allowedHosts?: string[]
}

export function invalidate(ctx: Context, p?: number, affected?: Invalidation) {
  if (affected)
    for (const run of byServer.get(ctx) ?? []) {
      if (p && run.project !== p) continue
      if (affected.exceptModel === run.model || affected.allowedHosts?.includes(run.host)) continue
      if (affected.model && affected.model !== run.model) continue
      if (affected.connection && affected.connection !== run.connection) continue
      if (affected.chatOnly && run.management) continue
      run.stop('Pi 配置已变更，请重新核对')
    }
  ctx.invalidateCatalog(p)
}
