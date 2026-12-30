import { z } from 'zod'
import { scopeRank, scopesByAccess, type ChatMessage, type ChatPage, type Scope } from '@orbit/contracts'
import { check, many, type DB } from '../db.ts'
import { transcript } from './prompt.ts'

export const pageQuery = z.object({
  before: z.coerce.number().int().positive().max(2147483647).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
})

// Only the private UI query joins edited drafts and published results. Neither
// the model's context nor read_history reads the user's output table.
export async function messagePage(
  db: DB,
  thread: number,
  { before, limit }: z.infer<typeof pageQuery>,
  message?: number,
): Promise<ChatPage> {
  const rows: ChatMessage[] = await many(
    db,
    `SELECT id,role,body,receiver,data,created,based_on_draft AS "basedOnDraft" FROM chat_messages WHERE thread=$1
     AND ($2::int IS NULL OR id<$2) AND ($3::int IS NULL OR id=$3)
     ORDER BY id DESC LIMIT $4`,
    thread,
    before,
    message,
    limit + 1,
  )
  const more = rows.length > limit
  if (more) rows.pop()
  const items = rows.reverse()
  const messages = new Map(items.map((m) => [m.id, m]))
  if (items.length) {
    const outputs = await many(
      db,
      `SELECT message,jsonb_strip_nulls(to_jsonb(o)-'message') AS value FROM chat_outputs o
       WHERE message=ANY($1::int[]) ORDER BY message,key`,
      [...messages.keys()],
    )
    for (const { message, value } of outputs) {
      const m = messages.get(message)!
      ;(m.outputs ??= []).push(value)
    }
  }
  return { items, next: more ? items[0].id : null }
}

export type ReadHistory = (offset: number) => Promise<{ text: string; next: number | null }>

// Freeze the upper bound before inserting this turn. Use exactly the same
// authorization predicate for automatic context and older on-demand pages.
export async function modelHistory(
  db: DB,
  thread: number,
  receiver: string,
  scope: Scope,
  explicit: number[],
  reference?: number,
  visible?: (row: ChatMessage) => Promise<boolean>,
  epoch = 0,
) {
  const allowed = scopesByAccess.filter((s) => scopeRank(s) <= scopeRank(scope))
  const args = [thread, receiver, allowed, explicit, reference ?? 0, epoch]
  const where = `thread=$1 AND id<>$5 AND
    ((receiver=$2 AND access_epoch=$6 AND data->>'scope'=ANY($3::text[]) AND NOT based_on_draft)
      OR (id=ANY($4::int[]) AND (access_epoch=$6 OR NOT based_on_draft)))`
  const rows: ChatMessage[] = await many(
    db,
    `SELECT id,role,body,data,receiver,based_on_draft AS "basedOnDraft" FROM chat_messages WHERE ${where} ORDER BY id DESC LIMIT 24`,
    ...args,
  )
  const until = rows[0]?.id
  const recent: ChatMessage[] = []
  for (const row of rows.reverse()) {
    if (!visible || (await visible(row))) recent.push(row)
  }
  const cursors = new Map([[0, { id: 0, start: 0 }]])
  const read: ReadHistory = async (offset) => {
    const cursor = cursors.get(offset)
    check(cursor, 400, '请使用上一页的 next 继续查阅')
    // Only small cursor coordinates survive between tool calls. A long draft
    // can span multiple pages without loading the rest of the conversation.
    const batch: ChatMessage[] = await many(
      db,
      `SELECT id,role,body,data,receiver,based_on_draft AS "basedOnDraft" FROM chat_messages WHERE ${where} AND id BETWEEN $7 AND $8
       ORDER BY id LIMIT 13`,
      ...args,
      cursor.id,
      until,
    )
    let text = ''
    for (const [index, row] of batch.entries()) {
      if (index === 12) {
        // A page made up entirely of invalidated sources still advances.
        const next = offset + Math.max(1, text.length)
        cursors.set(next, { id: row.id, start: 0 })
        return { text, next }
      }
      if (visible && !(await visible(row))) continue
      const start = row.id === cursor.id ? cursor.start : 0
      const turn = transcript(row)
      const line = turn.role + ' ' + turn.content + '\n'
      const part = line.slice(start, start + 4000 - text.length)
      text += part
      if (start + part.length < line.length) {
        const next = offset + text.length
        cursors.set(next, { id: row.id, start: start + part.length })
        return { text, next }
      }
    }
    return { text, next: null }
  }
  return { rows: recent, read: until ? read : undefined }
}
