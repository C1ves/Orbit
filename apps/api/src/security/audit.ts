import type { FastifyRequest } from 'fastify'
import { Problem, type DB } from '../db.ts'
import { ZodError } from 'zod'

type RecordInput = {
  action: string
  actor?: number
  result?: string
  source?: string
  target?: number
  entity?: string
  requestId?: string
  reason?: string
  details?: Record<string, unknown>
}

// Callers supply fixed operation and outcome labels. Never serialize request
// bodies, exception messages, credentials or free-form end-user content.
export async function audit(db: DB, entry: RecordInput) {
  const details = Object.fromEntries(
    Object.entries(entry.details || {}).filter(
      ([key, value]) =>
        /^[a-zA-Z][a-zA-Z0-9_]{0,39}$/.test(key) &&
        !/secret|token|key|password|recovery|factor|digest|cookie|content|body|name|url/i.test(key) &&
        (typeof value === 'boolean' || Number.isSafeInteger(value) || value === null),
    ),
  )
  await db.query(
    'INSERT INTO platform_audit(actor,action,result,source,entity,target,request_id,reason,details) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
    [
      entry.actor,
      entry.action,
      entry.result || '成功',
      entry.source || 'web',
      entry.entity,
      entry.target,
      entry.requestId,
      entry.reason,
      details,
    ],
  )
}

export const userEvent = (req: FastifyRequest, action: string, uid?: number): RecordInput => ({
  actor: uid,
  entity: 'user',
  target: uid,
  action,
  requestId: req.id,
})

export async function onFailure<T>(db: DB, entry: RecordInput, run: () => Promise<T>) {
  try {
    return await run()
  } catch (error) {
    const status = error instanceof Problem ? error.statusCode : error instanceof ZodError ? 400 : 500
    const reason =
      status === 429
        ? '短时限流'
        : status === 428
          ? '需重新验证'
          : status === 409
            ? '状态冲突'
            : status >= 500
              ? '服务不可用'
              : '校验未通过'
    // This runs after the operation's transaction rolled back.
    await audit(db, { ...entry, result: status >= 500 ? '失败' : '拒绝', reason })
    throw error
  }
}
