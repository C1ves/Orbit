import type { MessagePage } from '@orbit/contracts'
import { z } from 'zod'
import { id } from '../context.ts'
import { check, many, one, type DB } from '../db.ts'
import { messages, roomState } from './queries.ts'

export const pageId = z
  .string()
  .regex(/^[1-9]\d{0,9}$/)
  .transform(Number)
  .pipe(id)
const query = z
  .object({
    before: pageId.optional(),
    after: pageId.optional(),
    around: pageId.optional(),
    unread: z.literal('1').optional(),
    limit: pageId.pipe(z.number().max(80)).optional(),
    since: z
      .string()
      .regex(/^(0|[1-9]\d{0,18})$/)
      .optional(),
    from: pageId.optional(),
    to: pageId.optional(),
    tail: z.literal('1').optional(),
  })
  .strict()

// A page is either a chronological keyset, a window around a reply or
// mention, or a delta over a window the user already has in memory.
export async function history(c: DB, p: number, uid: number, raw: unknown): Promise<MessagePage> {
  const params = query.parse(raw)
  const { before, after, since, from, to, tail, limit = 48 } = params
  check(
    [before, after, params.around, params.unread, since].filter((v) => v !== undefined).length <= 1,
    400,
    '请选择一种消息定位方式',
  )
  const state = await roomState(c, uid, p)
  if (since !== undefined) {
    check(from && to && from <= to && !params.limit, 400, '请提供当前消息范围')
    const recover = { ...state, items: [], hasOlder: false, hasNewer: false, reset: true }
    if (BigInt(since) > BigInt(state.revision) || to > state.latest) return recover
    // An edit or recall also invalidates the excerpt quoted in every
    // visible reply. No old body is copied into an event or a history row.
    const rows = await many(
      c,
      `
      SELECT m.id FROM space_messages m
       LEFT JOIN space_messages r ON r.project=m.project AND m.reply=r.id
       WHERE m.project=$1 AND m.id>=$2 AND ($3::int IS NULL OR m.id<=$3)
         AND (m.revision>$4::bigint OR r.revision>$4::bigint)
       ORDER BY m.id LIMIT 101`,
      p,
      from,
      tail ? null : to,
      since,
    )
    if (rows.length > 100) return recover
    const items = await messages(
      c,
      p,
      rows.map((r) => r.id),
    )
    const { older } = await one(
      c,
      'SELECT EXISTS(SELECT FROM space_messages WHERE project=$1 AND id<$2) AS older',
      [p, from],
    )
    return { ...state, items, hasOlder: older, hasNewer: !tail && state.latest > to }
  }
  check(!from && !to && !tail, 400, '无效的消息范围')
  const around = params.around || (params.unread && state.firstUnread)
  const ids: number[] = []
  if (around) {
    await one(c, 'SELECT id FROM space_messages WHERE project=$1 AND id=$2', [p, around])
    const previous = await many(
      c,
      'SELECT id FROM space_messages WHERE project=$1 AND id<$2 ORDER BY id DESC LIMIT $3',
      p,
      around,
      Math.floor(limit / 2),
    )
    const next = await many(
      c,
      'SELECT id FROM space_messages WHERE project=$1 AND id>=$2 ORDER BY id LIMIT $3',
      p,
      around,
      limit - previous.length,
    )
    ids.push(...previous.reverse().map((r) => r.id), ...next.map((r) => r.id))
  } else {
    const rows = after
      ? await many(
          c,
          'SELECT id FROM space_messages WHERE project=$1 AND id>$2 ORDER BY id LIMIT $3',
          p,
          after,
          limit,
        )
      : await many(
          c,
          'SELECT id FROM space_messages WHERE project=$1 AND ($2::int IS NULL OR id<$2) ORDER BY id DESC LIMIT $3',
          p,
          before,
          limit,
        )
    ids.push(...(after ? rows : rows.reverse()).map((r) => r.id))
  }
  const items = await messages(c, p, ids)
  const { older } = await one(
    c,
    'SELECT EXISTS(SELECT FROM space_messages WHERE project=$1 AND id<$2) AS older',
    [p, ids[0] ?? after ?? before ?? 0],
  )
  return {
    ...state,
    items,
    hasOlder: older,
    hasNewer: state.latest > (ids.at(-1) ?? before ?? after ?? 0),
  }
}
