import { z } from 'zod'
import { transitions, type Task, type Source } from '@orbit/contracts'
import { check, one, many, type DB } from './db.ts'
import { key, id, link } from './context.ts'
export const fields = z.object({
  title: z.string().trim().min(1).max(180),
  description: z.string().max(8000).default(''),
  acceptance: z.string().max(4000).default(''),
  assignee: id.nullable().default(null),
  due: z.iso.date().nullable().default(null),
})
export const create = fields.extend({ key, message: id.optional(), link: link.optional() })
const edit = fields.extend({ version: id })
const act = z.object({
  action: z.enum(['start', 'submit', 'return', 'approve', 'archive', 'unarchive']),
  version: id,
  reason: z.string().trim().max(2000).default(''),
})

export async function validAssignee(c: DB, p: number, uid: number | null) {
  if (!uid) return
  const { rowCount } = await c.query(
    "SELECT 1 FROM project_members m JOIN users u ON u.id=m.uid WHERE m.project=$1 AND m.uid=$2 AND m.left_at IS NULL AND NOT u.disabled AND u.credential_state='active' FOR SHARE OF u,m",
    [p, uid],
  )
  check(rowCount, 409, '负责人已离开或账号不可用')
}
export async function lock(c: DB, p: number, t: number): Promise<Task> {
  return one(c, 'SELECT * FROM tasks WHERE project=$1 AND id=$2 AND deleted IS NULL FOR UPDATE', [p, t])
}
export async function existing(c: DB, p: number, l: Source) {
  await one(c, 'SELECT id FROM resources WHERE project=$1 AND id=$2 FOR UPDATE', [p, l.resource])
  return (
    await many(c, 'SELECT task FROM task_links WHERE resource=$1 AND source=$2', l.resource, l.source)
  )[0]?.task
}
export async function mutate(
  c: DB,
  p: number,
  t: number,
  uid: number,
  manage: boolean,
  method: string,
  body: unknown,
) {
  const old = await lock(c, p, t)
  const { version } = z.object({ version: id }).parse(body)
  check(old.version === version, 409, '任务已更新，请核对最新状态后再操作')
  let action: string,
    reason = '',
    state = old.state,
    archived = old.archived
  if (method === 'POST') {
    const b = act.parse(body)
    action = b.action
    if (b.action === 'archive' || b.action === 'unarchive') {
      check(manage, 403, '需要项目管理权限')
      check(state === 'done', 409, '仅已完成的任务可以归档')
      archived = b.action === 'archive'
      check(archived !== old.archived, 409, '归档状态已更新')
    } else {
      const [from, to] = transitions[b.action]
      check(state === from, 409, '当前状态不支持该操作')
      check(state === 'review' ? manage : uid === old.assignee, 403, '没有执行此操作的权限')
      if (action === 'return') {
        check(b.reason, 400, '请填写退回原因')
        reason = b.reason
        await c.query(
          'UPDATE task_files SET submitted_version=NULL WHERE task=$1 AND submitted_version IS NOT NULL',
          [t],
        )
      }
      if (action === 'submit') reason = b.reason
      state = to
      if (action === 'submit')
        await c.query(
          'UPDATE task_files l SET submitted_version=coalesce(l.source_version,f.current_version) FROM project_files f WHERE l.file=f.id AND l.task=$1 AND l.submitted_version IS NULL AND f.trashed IS NULL',
          [t],
        )
      if (action === 'approve')
        await c.query(
          'UPDATE task_files l SET accepted_version=coalesce(l.submitted_version,f.current_version) FROM project_files f WHERE l.file=f.id AND l.task=$1 AND f.trashed IS NULL',
          [t],
        )
    }
  } else {
    check(manage, 403, '需要项目管理权限')
    if (method === 'DELETE') {
      check(state === 'todo' || state === 'done', 409, '仅可删除待处理或已完成的任务')
      action = 'delete'
      await c.query('DELETE FROM task_links WHERE task=$1', [t])
      await c.query('DELETE FROM task_files WHERE task=$1', [t])
      if (old.origin?.discussion)
        await c.query('UPDATE space_messages SET task=NULL WHERE project=$1 AND id=$2 AND task=$3', [
          p,
          old.origin.discussion,
          t,
        ])
      await c.query('UPDATE tasks SET deleted=now() WHERE id=$1', [t])
    } else {
      check(old.state === 'todo', 409, '仅可修改待处理任务')
      const b = edit.parse(body)
      await validAssignee(c, p, b.assignee)
      action = b.assignee === old.assignee ? 'edit' : 'assign'
      if (action === 'assign') {
        const users = await many(
          c,
          'SELECT id,name FROM users WHERE id IN ($1,$2)',
          old.assignee,
          b.assignee,
        )
        const who = (u: number | null) => users.find((row) => row.id === u)?.name || '未分配'
        reason = who(old.assignee) + ' → ' + who(b.assignee)
      }
      await c.query(
        'UPDATE tasks SET title=$2,description=$3,acceptance=$4,assignee=$5,due=$6 WHERE id=$1',
        [t, b.title, b.description, b.acceptance, b.assignee, b.due],
      )
    }
  }
  const row = await one(
    c,
    'UPDATE tasks SET state=$2,archived=$4,version=version+1 WHERE id=$1 AND version=$3 RETURNING id,version,state,archived',
    [t, state, version, archived],
  )
  await c.query(
    'INSERT INTO task_events(task,version,actor,action,previous,current,reason) VALUES($1,$2,$3,$4,$5,$6,$7)',
    [t, row.version, uid, action, old.state, state, reason],
  )
  return row
}
