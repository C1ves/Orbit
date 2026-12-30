import { z } from 'zod'
import { messageReferenceLimit } from '@orbit/contracts'
import { id, key, once } from './context.ts'
import { check, one, type DB } from './db.ts'
import { referenceIndex } from './messages/queries.ts'
import { fields } from './taskWrites.ts'

// Only the member-facing form accepts a shared discussion as a source.
// Pi keeps its private message/link workflow and the Agent API its own scopes.
export const fromDiscussion = z.strictObject({
  ...fields.shape,
  key,
  discussion: z.strictObject({ id, version: id }),
})

const references = z
  .array(z.strictObject({ kind: z.enum(['task', 'doc', 'file']), id }))
  .max(messageReferenceLimit)

export async function convertDiscussion(
  c: DB,
  p: number,
  uid: number,
  input: z.infer<typeof fromDiscussion>,
  insert: () => Promise<{ id: number }>,
) {
  // writeMember already holds the project lock. Serialize editors, withdrawals
  // and different members independently confirming the same discussion.
  const { id: message, version } = input.discussion
  const source = await one(
    c,
    `SELECT m.author,m.version,m.withdrawn,m.refs,t.id AS task
     FROM space_messages m LEFT JOIN tasks t
       ON t.project=m.project AND t.id=m.task AND t.deleted IS NULL
     WHERE m.project=$1 AND m.id=$2 FOR UPDATE OF m`,
    [p, message],
  )
  check(!source.withdrawn, 409, '消息已撤回，无法转为任务')
  check(source.version === version, 409, '消息已编辑，请重新核对内容后再转为任务')
  let linked = source.task
  const result = await once(c, p, uid, 'create', input, async () => {
    if (linked) return { id: linked, reused: true }
    // Re-read the references from this exact message revision. Client-provided
    // labels, IDs, file versions and excerpts are never used for association.
    const parsed = references.safeParse(source.refs)
    const unavailable = '引用的资料已不可用，请先核对原消息'
    check(parsed.success, 409, unavailable)
    const refs = parsed.data
    check((await referenceIndex(c, p, refs)).size === refs.length, 409, unavailable)
    const files = refs.filter((ref) => ref.kind === 'file').map((ref) => ref.id)
    const task = await insert()
    if (files.length) {
      const { rowCount } = await c.query(
        `INSERT INTO task_files(project,task,file,author,source_version)
         SELECT project,$2,id,$3,current_version FROM project_files
         WHERE project=$1 AND trashed IS NULL AND kind<>'folder' AND current_version IS NOT NULL
           AND id=ANY($4::int[])`,
        [p, task.id, uid, files],
      )
      check(rowCount === files.length, 409, unavailable)
    }
    const origin = {
      uid: source.author,
      label: '项目交流',
      discussion: message,
      references: refs.filter((ref) => ref.kind !== 'file'),
    }
    await c.query('UPDATE tasks SET origin=$3 WHERE project=$1 AND id=$2', [p, task.id, origin])
    await c.query('UPDATE space_messages SET task=$3 WHERE project=$1 AND id=$2', [p, message, task.id])
    linked = task.id
    return task
  })
  // A lost response must not resurrect a deleted task or return a stale ID
  // after another member has created a replacement from the same message.
  check(result.id === linked, 409, '原任务已删除，请回到消息重新确认')
  return result
}
