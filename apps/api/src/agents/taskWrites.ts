import { z } from 'zod'
import { one, check, many } from '../db.ts'
import { id } from '../context.ts'
import { insertTask } from '../tasks.ts'
import { fields, lock, mutate } from '../taskWrites.ts'
import { comment, addComment } from '../comments.ts'
import { attach } from '../files/index.ts'
import { fileBytes } from '../files/catalog.ts'
import { Conflict, type Endpoint, type Operation } from './endpoint.ts'
import { checkAction, contextPath, taskRow } from './taskAccess.ts'
import { exampleLink } from './resourceUtils.ts'

const task = '/tasks/:task'
const example = {
  id: 41,
  num: 12,
  state: 'todo',
  version: 1,
  link: exampleLink('board?task=41'),
}
const edition = z.strictObject({ file: id, versionId: id })
const source = edition.extend({ page: id.optional() }).strict()
const document = z.strictObject({ document: id, versionId: id })
const expected = id.describe('context.task.version')
const createBody = fields.extend({ sources: z.array(source).max(10).default([]) }).strict()
// A partial update cannot apply defaults from the task creation form.
const patchBody = z.strictObject({
  version: expected,
  title: fields.shape.title.optional(),
  description: fields.shape.description.removeDefault().optional(),
  acceptance: fields.shape.acceptance.removeDefault().optional(),
  due: fields.shape.due.removeDefault().optional(),
  assignee: fields.shape.assignee.removeDefault().optional(),
})
const actionBody = z.strictObject({
  version: expected,
  action: z.enum(['start', 'submit']),
  reason: z.string().trim().max(2000).default('').describe('交付摘要、已验证事项及遗留问题'),
  files: z.array(edition).max(20).default([]),
  documents: z.array(document).max(10).default([]),
})

async function requireVersion(op: Operation) {
  const t = await lock(op.c, op.p, op.params.task)
  if (t.version !== op.body.version)
    throw new Conflict('任务已更新，请重新核对', t.version, contextPath(t.id))
  return t
}
async function receipt(op: Operation, id: number) {
  const { version, num, state, publicId } = await taskRow(op, id)
  return { id, num, state, version, link: op.link('board?task=' + id, { task: publicId }) }
}
function mayAssign(op: Operation, uid?: number | null) {
  check(!uid || uid === op.uid || op.scopes.has('tasks:assign'), 403, '此授权只能创建本人或未分配的任务')
}
async function verifyFile(op: Operation, ref: z.infer<typeof edition>) {
  if (!op.scopes.has('files:read')) {
    const [own] = await many(
      op.c,
      'SELECT id FROM file_versions WHERE file=$1 AND id=$2 AND agent=$3',
      ref.file,
      ref.versionId,
      op.agent,
    )
    check(own, 403, '只能关联此授权上传的文件版本')
  }
  return fileBytes(op.c, op.p, ref.file, ref.versionId)
}
async function verifyDocument(op: Operation, ref: z.infer<typeof document>) {
  const row = await one(
    op.c,
    `SELECT v.agent,v.kind FROM document_versions v JOIN resources r ON r.id=v.resource
   WHERE r.project=$1 AND r.id=$2 AND v.id=$3 AND r.kind='doc'
   AND ($4 OR v.agent=$5)`,
    [op.p, ref.document, ref.versionId, op.scopes.has('documents:read'), op.agent],
  )
  check(row.kind !== 'edit', 409, '自动保存版本可能合并，请先在网页命名版本或提交新文档')
}
async function validateProofs(op: Operation) {
  const body: z.infer<typeof actionBody> = op.body
  if (body.documents.length || body.files.length)
    check(body.action === 'submit', 400, '只有提交验收时可以附加交付物')
  check(
    new Set(body.files.map((f) => f.file)).size === body.files.length,
    400,
    '同一交付物只能指定一个版本',
  )
  for (const d of body.documents) await verifyDocument(op, d)
  if (body.files.length) check(op.scopes.has('files:upload'), 403, '需要交付文件权限')
  for (const ref of body.files) await verifyFile(op, ref)
}
const createTask: Endpoint = {
  method: 'POST',
  path: '/tasks',
  operationId: 'createTask',
  summary:
    '新建待处理任务。due 省略或为 null 表示截止日期不限。为其他成员指派需 tasks:assign。sources 为读取过的文件版本及可选 PDF 页。',
  scopes: ['tasks:create'],
  body: createBody,
  example,
  async replay(op, result) {
    await taskRow(op, result.id)
    mayAssign(op, op.body.assignee)
    for (const ref of op.body.sources) await verifyFile(op, ref)
  },
  async run(op) {
    const { c, p, uid, live } = op
    const { sources, ...fields }: z.infer<typeof createBody> = op.body
    mayAssign(op, fields.assignee)
    if (sources.length) check(op.scopes.has('files:read'), 403, '需要文件读取授权')
    check(new Set(sources.map((s) => s.file)).size === sources.length, 400, '同一来源只能指定一个版本')
    const t = await insertTask(c, live, p, uid, fields)
    for (const ref of sources) {
      const file = await verifyFile(op, ref)
      check(!ref.page || file.kind === 'pdf', 400, '仅 PDF 支持页码')
      await c.query(
        `INSERT INTO task_files(project,task,file,author,source_version,source_page)
         VALUES($1,$2,$3,$4,$5,$6)`,
        [p, t.id, ref.file, uid, ref.versionId, ref.page],
      )
    }
    return receipt(op, t.id)
  },
}
const patch: Endpoint = {
  method: 'PATCH',
  path: task,
  operationId: 'updateTask',
  summary:
    '调整待处理任务及负责人。省略的字段保留，assignee 为 null 时解除指派，due 为 null 时清除截止日期。',
  scopes: ['tasks:assign'],
  body: patchBody,
  example: { ...example, version: 2 },
  async replay(op) {
    await taskRow(op)
  },
  async run(op) {
    const old = await requireVersion(op)
    checkAction(op, old, 'edit')
    check(Object.keys(op.body).length > 1, 400, '请指定要修改的字段')
    const current = await taskRow(op)
    await mutate(op.c, op.p, old.id, op.uid, op.project.manage, 'PATCH', { ...current, ...op.body })
    return receipt(op, old.id)
  },
}
const actions: Endpoint = {
  method: 'POST',
  path: task + '/actions',
  operationId: 'advanceTask',
  summary:
    '本人负责的任务可 start 或 submit。提交时可附验证结果与固定版交付物，退回和验收仅在网页操作。',
  scopes: ['tasks:work'],
  body: actionBody,
  example: { ...example, state: 'doing', version: 2 },
  async replay(op) {
    const t = await taskRow(op)
    check(t.assignee === op.uid, 403, '任务已交接')
    await validateProofs(op)
  },
  async run(op) {
    const old = await requireVersion(op)
    const body: z.infer<typeof actionBody> = op.body
    checkAction(op, old, body.action)
    await validateProofs(op)
    for (const ref of body.files) await attach(op.c, op.p, op.uid, old.id, ref.file, ref.versionId)
    const row = await mutate(op.c, op.p, old.id, op.uid, op.project.manage, 'POST', body)
    if (body.documents.length)
      await op.c.query(
        'UPDATE task_events SET artifacts=artifacts||$3::jsonb WHERE task=$1 AND version=$2',
        [old.id, row.version, JSON.stringify(body.documents)],
      )
    return receipt(op, old.id)
  },
}
const add: Endpoint = {
  method: 'POST',
  path: task + '/comments',
  operationId: 'addComment',
  summary: '记录讨论、进度、阻塞或下一步。评论不改变状态或负责人。',
  scopes: ['comments:write'],
  body: comment.strict(),
  example: { id: 16, task: 41, link: exampleLink('board?task=41') },
  async replay(op, result) {
    await taskRow(op)
    await one(op.c, 'SELECT id FROM comments WHERE id=$1 AND task=$2 AND agent=$3', [
      result.id,
      op.params.task,
      op.agent,
    ])
  },
  async run(op) {
    const t = op.params.task
    const row = await addComment(op.c, op.p, t, op.uid, op.body.body)
    const { publicId } = await one(
      op.c,
      'SELECT public_id AS "publicId" FROM tasks WHERE project=$1 AND id=$2 AND deleted IS NULL',
      [op.p, t],
    )
    return { id: row.id, task: t, link: op.link('board?task=' + t, { task: publicId }) }
  },
}
const link: Endpoint = {
  method: 'POST',
  path: task + '/files',
  operationId: 'attachDelivery',
  summary: '指定交付文件版本并递增任务版本。没有文件读取范围时只能关联此 Agent 上传的版本。',
  scopes: ['files:upload'],
  body: edition.extend({ version: expected }).strict(),
  example: { task: 41, version: 3, file: 31, versionId: 104 },
  async replay(op) {
    const t = await taskRow(op)
    check(t.assignee === op.uid || op.scopes.has('tasks:assign'), 403, '任务已交接')
    await verifyFile(op, op.body)
  },
  async run(op) {
    const old = await requireVersion(op)
    checkAction(op, old, 'attach')
    const metadata = await verifyFile(op, op.body)
    const { file, versionId } = op.body
    await attach(op.c, op.p, op.uid, old.id, file, versionId)
    const { version } = await one(
      op.c,
      'UPDATE tasks SET version=version+1 WHERE id=$1 RETURNING version',
      [old.id],
    )
    await op.c.query(
      `INSERT INTO task_events(task,version,actor,action,previous,current,artifacts)
    VALUES($1,$2,$3,'delivery',$4,$4,$5)`,
      [
        old.id,
        version,
        op.uid,
        old.state,
        JSON.stringify([{ file, versionId, number: metadata.number }]),
      ],
    )
    return { task: old.id, version, file, versionId }
  },
}
export const taskWrites: Endpoint[] = [createTask, patch, actions, add, link]
