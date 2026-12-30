import type { Task } from '@orbit/contracts'
import { one, check } from '../db.ts'
import type { Operation } from './endpoint.ts'
import { visibleText } from './resourceUtils.ts'

export function taskActions(op: Operation, t: Pick<Task, 'state' | 'assignee' | 'archived'>) {
  const allowed: string[] = []
  if (op.project.archived) return allowed
  const own = t.assignee === op.uid
  if (op.scopes.has('comments:write')) allowed.push('comment')
  if (!t.archived) {
    if (own && op.scopes.has('tasks:work')) {
      if (t.state === 'todo') allowed.push('start')
      if (t.state === 'doing') allowed.push('submit')
    }
    if (t.state === 'todo' && op.scopes.has('tasks:assign')) allowed.push('edit', 'assign')
    if (
      (own || op.scopes.has('tasks:assign')) &&
      op.scopes.has('files:upload') &&
      ['todo', 'doing'].includes(t.state)
    )
      allowed.push('attach')
  }
  return allowed
}
export function checkAction(op: Operation, t: Task, action: string) {
  check(taskActions(op, t).includes(action), 403, '当前任务状态或授权不允许此操作')
}
export async function taskRow(op: Operation, t = op.params.task) {
  return one(
    op.c,
    `SELECT t.id,t.public_id AS "publicId",t.num,t.title,t.state,t.version,t.archived,t.assignee,t.due::text,
       t.description,t.acceptance,u.name AS "assigneeName",
       (SELECT reason FROM task_events WHERE task=t.id AND action='return' ORDER BY version DESC LIMIT 1) AS "returnReason"
  FROM tasks t LEFT JOIN users u ON u.id=t.assignee
  WHERE t.project=$1 AND t.id=$2 AND t.deleted IS NULL`,
    [op.p, t],
  )
}
export const contextPath = (task: number) => '/tasks/' + task + '/context'
export function summary(op: Operation, t: Record<string, any>) {
  const { id, num, state, version, archived, due, assignee, assigneeName, returnReason } = t
  return {
    id,
    num,
    title: visibleText(op, t.title),
    state,
    version,
    archived,
    due,
    assignee,
    assigneeName,
    returnReason: returnReason ? visibleText(op, returnReason) : null,
    link: op.link('board?task=' + id, { task: t.publicId }),
    context: '/api/v1/projects/' + op.p + contextPath(id),
    allowedActions: taskActions(op, { state, assignee, archived }),
  }
}
