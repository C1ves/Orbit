import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { ChatMessage, ChatOutput, ChatOutputWrite } from '@orbit/contracts'
import { id, key, writeMember, param, type Context } from '../context.ts'
import { check, many, one, transaction, type DB } from '../db.ts'
import { createResource } from '../projects.ts'
import { create } from '../taskWrites.ts'
import { createTask } from '../tasks.ts'
import type { LiveDocs } from '../sources.ts'

const fields = z.strictObject({
  key: z.union([z.literal('document'), key]),
  title: z.string().max(180).optional(),
  content: z.string().optional(),
  acceptance: z.string().max(4000).optional(),
})
export const referenceInput = fields.extend({ message: id })
const write = fields.extend({
  accessEpoch: z.number().int().nonnegative().default(0),
  projectEpoch: z.number().int().nonnegative().default(0),
  revision: z.number().int().min(0).max(2147483647),
  publish: z.boolean().optional(),
  legacyKey: key.optional(),
})

export type Address = { p: number; uid: number; thread: number; message: number }
type Reply = Pick<ChatMessage, 'receiver' | 'data' | 'body'>

// Lock the parent row, including on the first save when the output has no row
// to lock yet. Thread, account and project must all match the source reply.
export function sourceMessage(db: DB, a: Address, lock = false): Promise<Reply> {
  return one(
    db,
    `SELECT m.receiver,m.data-'sources' AS data,m.body FROM chat_messages m
     JOIN conversations c ON c.id=m.thread
     WHERE m.id=$1 AND m.thread=$2 AND c.uid=$3 AND c.project=$4 AND m.role='assistant'
     ${lock ? 'FOR UPDATE OF m' : ''}`,
    [a.message, a.thread, a.uid, a.p],
  )
}

async function savedOutput(db: DB, message: number, key: string): Promise<ChatOutput | undefined> {
  const [row] = await many(
    db,
    "SELECT jsonb_strip_nulls(to_jsonb(o)-'message') AS value FROM chat_outputs o WHERE message=$1 AND key=$2",
    message,
    key,
  )
  return row?.value
}

export function slot(m: Reply, key: string) {
  if (key === 'document') {
    check(m.data.document || m.body.trim())
    return
  }
  const proposal = m.data.items?.find((item) => item.key === key)
  check(proposal)
  return proposal
}

export function draftFields(m: Reply, b: z.infer<typeof fields>, complete: boolean) {
  if (b.key === 'document') {
    check(b.content !== undefined && b.acceptance === undefined, 400, '请提供文档正文')
    if (complete) check(b.content.trim(), 400, '文档正文不能为空')
    const first = b.content.match(/^#\s+(.+)$/m)?.[1] || b.content.split('\n')[0]
    const title = b.title?.trim() || m.data.document?.title || first.trim().slice(0, 90) || 'Pi 文档'
    check(title.length <= 100, 400, '文档标题过长')
    return { title, content: b.content }
  }
  check(
    b.title !== undefined && b.acceptance !== undefined && b.content === undefined,
    400,
    '请提供任务标题和验收标准',
  )
  if (complete) check(b.title.trim(), 400, '请填写任务标题')
  return { title: b.title, acceptance: b.acceptance }
}

// Older tabs can finish a legacy save after the migration. A plain reply may
// only have a session-local UUID. Resolve it against that user's actual write.
async function legacyResult(db: DB, a: Address, operation: string, key: string) {
  const [prior] = await many(
    db,
    'SELECT result FROM operation_keys WHERE project=$1 AND uid=$2 AND operation=$3 AND key=$4',
    a.p,
    a.uid,
    operation,
    key,
  )
  if (!prior) return
  const sql =
    operation === 'resource'
      ? "SELECT id AS resource,name AS title FROM resources WHERE project=$1 AND id=$2 AND kind='doc'"
      : 'SELECT id AS task,title,acceptance FROM tasks WHERE project=$1 AND id=$2'
  const [target] = await many(db, sql, a.p, prior.result.id)
  check(target, 409, '此前保存的成果不可用，请刷新后核对')
  if (target.resource) {
    const [claim] = await many(
      db,
      'SELECT message FROM chat_outputs WHERE resource=$1 AND message<>$2',
      target.resource,
      a.message,
    )
    check(!claim, 409, '该文档已关联其他回复，请核对原始消息')
  }
  return target
}

function sameDraft(a: Omit<ChatOutput, 'key' | 'revision'>, b: ReturnType<typeof draftFields>) {
  return a.title === b.title && a.content === b.content && a.acceptance === b.acceptance
}

async function persist(db: DB, message: number, output: ChatOutput) {
  const { key, revision, title, content, acceptance, resource, task } = output
  await db.query(
    `INSERT INTO chat_outputs(message,key,revision,title,content,acceptance,resource,task)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8)
     ON CONFLICT(message,key) DO UPDATE SET revision=excluded.revision,title=excluded.title,
     content=excluded.content,acceptance=excluded.acceptance,resource=excluded.resource,task=excluded.task`,
    [message, key, revision, title, content, acceptance, resource, task],
  )
  return { output, changed: true }
}

async function save(db: DB, live: LiveDocs, a: Address, b: ChatOutputWrite) {
  const { p, uid, message } = a
  const source = await sourceMessage(db, a, true)
  const proposal = slot(source, b.key)
  const prior = await savedOutput(db, message, b.key)
  const draft = draftFields(source, b, !!b.publish)
  const published = prior?.task || prior?.resource
  const same = prior && sameDraft(prior, draft)
  const importing = b.legacyKey && !proposal && !source.data.document && !b.publish
  if (prior && published) {
    // An untouched suggestion on a stale device can open the actual result.
    // A locally edited version still needs to be reviewed against that result.
    const original =
      proposal ??
      draftFields(
        source,
        {
          key: 'document',
          content: source.data.document?.content ?? source.body,
        },
        false,
      )
    if (same || importing || (b.publish && b.revision === 0 && sameDraft(original, draft)))
      return { output: prior, changed: false }
  }
  // Lost responses, cross-device double clicks, and an autosave racing its
  // identical publish all converge. Different edits must present a comparison.
  check(
    !published && (same || (prior?.revision ?? 0) === b.revision),
    409,
    '另一端已更新这份成果，请核对两个版本',
  )
  const revision = (prior?.revision ?? 0) + 1
  const output: ChatOutput = { key: b.key, revision, ...draft }
  const oldKey = proposal?.key ?? source.data.document?.key ?? b.legacyKey
  if (oldKey && (b.publish || b.legacyKey)) {
    // Use the same lock as once() so a concurrent legacy request cannot slip
    // between lookup and creation with a different payload for the same UUID.
    await one(db, 'SELECT id FROM projects WHERE id=$1 FOR UPDATE', [p])
    const legacy = await legacyResult(db, a, proposal ? 'create' : 'resource', oldKey)
    if (legacy) return persist(db, message, { key: b.key, revision, ...legacy })
  }
  if (prior && same && !b.publish) return { output: prior, changed: false }
  if (b.publish) {
    if (proposal) {
      const task = create.parse({
        title: draft.title,
        acceptance: draft.acceptance,
        key: proposal.key,
        message,
        link: proposal.selection,
      })
      output.task = (await createTask(db, live, p, uid, task)).id
    } else {
      output.resource = (
        await createResource(db, p, uid, {
          name: draft.title,
          key: source.data.document?.key ?? randomUUID(),
          kind: 'doc',
          content: draft.content,
        })
      ).id
    }
  }
  return persist(db, message, output)
}

export function outputRoutes({ app, db, notify, notifyChat }: Context, live: LiveDocs, base: string) {
  app.post(base + '/threads/:t/messages/:m/outputs', async (req) => {
    const p = param(req),
      uid = req.user.id,
      thread = param(req, 't'),
      message = param(req, 'm')
    const b = write.parse(req.body)
    const { output, changed } = await transaction(db, async (c) => {
      const membership = await writeMember(c, p, uid, false, req.sid, 'pi')
      check(
        membership.access_epoch === b.accessEpoch && membership.epoch === b.projectEpoch,
        409,
        '项目权限已变更，请刷新后重新操作',
      )
      return save(c, live, { p, uid, thread, message }, b)
    })
    if (changed) {
      const origin = req.headers['x-orbit-tab']
      if (output.resource || output.task) notify(p, output.task, origin)
      notifyChat(p, uid, { thread, message, origin: typeof origin === 'string' ? origin : undefined })
    }
    return output
  })
}
