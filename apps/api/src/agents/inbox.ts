import { z } from 'zod'
import { many, one } from '../db.ts'
import type { Endpoint, Operation } from './endpoint.ts'
import { exampleLink, pagination, visibleText, placeLink, objectLink } from './resourceUtils.ts'
import { summary, taskRow } from './taskAccess.ts'

const example = {
  id: 41,
  num: 12,
  title: '签到页',
  state: 'todo',
  version: 1,
  assignee: 7,
  assigneeName: 'lin_07',
  archived: false,
  due: null,
  returnReason: null,
  context: '/api/v1/projects/9/tasks/41/context',
  allowedActions: ['comment', 'start', 'attach'],
  link: exampleLink('board?task=41'),
}
const read = ['tasks:read'] as const
const watermark = async (op: Operation) =>
  (await one(op.c, 'SELECT coalesce(max(id),0)::text AS n FROM project_events WHERE project=$1', [op.p]))
    .n
const inbox: Endpoint = {
  method: 'GET',
  path: '/inbox',
  operationId: 'getInbox',
  summary: '我的在办、退回与待人工验收项。保留第一页的 cursor，补拉分页期间的变化。',
  scopes: [...read],
  query: z.strictObject(pagination),
  example: { items: [{ ...example, category: 'assigned' }], next: null, cursor: '<cursor>' },
  async run(op) {
    const { limit, offset } = op.query
    const rows = await many(
      op.c,
      `SELECT t.id,t.public_id AS "publicId",t.num,t.title,t.state,t.version,t.assignee,t.due::text,t.archived,u.name AS "assigneeName",
     (SELECT reason FROM task_events WHERE task=t.id AND action='return' ORDER BY version DESC LIMIT 1) AS "returnReason",
     (SELECT action FROM task_events WHERE task=t.id ORDER BY version DESC LIMIT 1) AS latest
     FROM tasks t LEFT JOIN users u ON u.id=t.assignee WHERE t.project=$1 AND t.deleted IS NULL AND NOT t.archived
      AND t.state<>'done' AND (t.assignee=$2 OR (t.state='review' AND $3))
     ORDER BY (t.state='review') DESC,t.due NULLS LAST,t.id LIMIT $4 OFFSET $5`,
      op.p,
      op.uid,
      op.project.role !== 'member',
      limit + 1,
      offset,
    )
    return {
      items: rows.slice(0, limit).map((t) => ({
        ...summary(op, t),
        category:
          t.state === 'review'
            ? op.project.role !== 'member'
              ? 'humanReview'
              : 'submitted'
            : t.latest === 'return'
              ? 'returned'
              : t.latest === 'handoff'
                ? 'handedOver'
                : 'assigned',
      })),
      next: rows.length > limit ? offset + limit : null,
      cursor: op.cursor.encode(await watermark(op)),
    }
  },
}
const changes: Endpoint = {
  method: 'GET',
  path: '/changes',
  operationId: 'getChanges',
  summary: '按事件 ID 顺序拉取有权查看的动态。处理完成后保存 cursor。',
  scopes: [...read],
  query: z.strictObject({ cursor: z.string().min(1).max(128), limit: pagination.limit }),
  example: {
    items: [
      {
        id: '128',
        source: 'web',
        action: 'task.return',
        task: 41,
        version: 4,
        recipient: 7,
        reason: '请补验证',
      },
    ],
    more: false,
    cursor: '<next>',
  },
  async run(op) {
    const { cursor, limit } = op.query
    const after = op.cursor.decode(cursor)
    const rows = await many(
      op.c,
      `SELECT e.id::text,e.source,e.action,e.created,e.actor,e.agent,g.name AS "agentName",e.task,e.version,e.recipient,
       e.comment,e.resource,e.file,e.file_version AS "versionId",h.reason,c.body
      FROM project_events e LEFT JOIN agent_grants g ON g.id=e.agent
      LEFT JOIN task_events h ON e.task=h.task AND h.version=e.version AND e.action='task.'||h.action
      LEFT JOIN comments c ON c.id=e.comment AND c.task=e.task
      WHERE e.project=$1 AND e.id>$2 AND (e.action LIKE 'task.%' OR e.action LIKE 'comment.%'
       OR ($3 AND e.action LIKE 'doc.%') OR ($4 AND e.action LIKE 'canvas.%') OR ($5 AND e.action LIKE 'file.%'))
      ORDER BY e.id LIMIT $6`,
      op.p,
      after,
      op.scopes.has('documents:read'),
      op.scopes.has('canvases:read'),
      op.scopes.has('files:read'),
      limit + 1,
    )
    const more = rows.length > limit
    const items = rows.slice(0, limit).map((row) => {
      if (row.body) row.body = visibleText(op, row.body)
      if (row.reason) row.reason = visibleText(op, row.reason)
      return Object.fromEntries(Object.entries(row).filter(([, v]) => v !== null && v !== ''))
    })
    const next = more ? rows[limit - 1].id : await watermark(op)
    return { items, more, cursor: op.cursor.encode(next) }
  },
}

const context: Endpoint = {
  method: 'GET',
  path: '/tasks/:task/context',
  operationId: 'getTaskContext',
  summary: '任务、验收标准、最近讨论、交付版本、授权范围内的资料索引和允许的动作。',
  scopes: [...read],
  query: z.strictObject(pagination),
  example: {
    task: { ...example, description: '见活动方案', acceptance: '可导出签到结果' },
    comments: [],
    events: [],
    files: [],
    resources: [],
    next: null,
  },
  async run(op) {
    const {
      c,
      p,
      params: { task },
    } = op
    const { limit, offset } = op.query
    const t = await taskRow(op)
    const comments = await many(
      c,
      `SELECT x.id,x.author,u.name,x.agent,g.name AS "agentName",x.body,x.created,x.edited FROM comments x
     JOIN users u ON u.id=x.author LEFT JOIN agent_grants g ON g.id=x.agent WHERE task=$1 ORDER BY x.id DESC LIMIT $2 OFFSET $3`,
      task,
      limit + 1,
      offset,
    )
    const rows = await many(
      c,
      `SELECT h.actor,u.name,h.agent,g.name AS "agentName",h.action,h.version,h.current,h.reason,h.created,
     h.previous_assignee AS "fromAssignee",h.next_assignee AS "toAssignee",h.artifacts FROM task_events h
     JOIN users u ON u.id=h.actor LEFT JOIN agent_grants g ON g.id=h.agent WHERE h.task=$1 ORDER BY h.version DESC LIMIT 50`,
      task,
    )
    const files = op.scopes.has('files:read')
      ? await many(
          c,
          `SELECT f.id,f.public_id AS "publicId",f.name,f.kind,f.current_version AS "currentVersion",
        l.source_version AS "sourceVersion",l.submitted_version AS "submittedVersion",l.accepted_version AS "acceptedVersion",
        coalesce(l.accepted_version,l.submitted_version,l.source_version,f.current_version) AS "versionId",l.source_page AS page
        FROM task_files l JOIN project_files f ON f.id=l.file WHERE l.task=$1 AND f.project=$2 AND f.trashed IS NULL ORDER BY f.id`,
          task,
          p,
        )
      : []
    const resources = await many(
      c,
      `SELECT r.id,r.public_id AS "publicId",r.kind,r.name,r.revision,l.source FROM task_links l
       JOIN resources r ON r.id=l.resource AND l.project=r.project WHERE l.task=$1 AND l.project=$2
        AND (($3 AND r.kind='doc') OR ($4 AND r.kind='canvas')) ORDER BY r.id`,
      task,
      p,
      op.scopes.has('documents:read'),
      op.scopes.has('canvases:read'),
    )
    // A detached file may still be part of an older submission. Check
    // that exact version and the current project before exposing its ID.
    const editions = op.scopes.has('files:read')
      ? rows.flatMap((r) =>
          r.artifacts
            .filter((a: { file?: number }) => a.file)
            .map((a: { versionId: number }) => a.versionId),
        )
      : []
    const readable = new Set(
      editions.length
        ? (
            await many(
              c,
              `SELECT v.id FROM file_versions v
      JOIN project_files f ON f.id=v.file WHERE f.project=$1 AND f.trashed IS NULL AND v.id=ANY($2::int[])`,
              p,
              editions,
            )
          ).map((v) => v.id)
        : [],
    )
    return {
      task: {
        ...summary(op, t),
        description: visibleText(op, t.description),
        acceptance: visibleText(op, t.acceptance),
      },
      comments: comments.slice(0, limit).map((r) => ({ ...r, body: visibleText(op, r.body) })),
      next: comments.length > limit ? offset + limit : null,
      events: rows.map((r) => ({
        ...r,
        reason: visibleText(op, r.reason),
        artifacts: r.artifacts.filter((a: { file?: number; document?: number; versionId: number }) =>
          a.file ? readable.has(a.versionId) : a.document && op.scopes.has('documents:read'),
        ),
      })),
      files: files.map(({ publicId, ...f }) => ({
        ...f,
        link: placeLink(op, { file: f.id, version: f.versionId, page: f.page || undefined }, publicId),
      })),
      resources: resources.map(({ publicId, ...r }) => {
        const name = visibleText(op, r.name)
        return { ...r, name, link: objectLink(op, r.kind, r.id, publicId, r.source) }
      }),
    }
  },
}
const members: Endpoint = {
  method: 'GET',
  path: '/members',
  operationId: 'findMembers',
  summary: '按用户名或昵称查找有效成员。name 是唯一用户名，昵称可重名，请核对后再指派。',
  scopes: ['members:read'],
  query: z.strictObject({ q: z.string().trim().max(100).default(''), ...pagination }),
  example: { items: [{ id: 7, name: 'lin_07', nickname: '小林' }], next: null },
  async run({ c, p, query: { q, limit, offset } }) {
    const rows = await many(
      c,
      `SELECT u.id,u.name,coalesce(u.nickname,u.name) AS nickname FROM users u JOIN project_members m ON m.uid=u.id
      WHERE m.project=$1 AND m.left_at IS NULL AND NOT u.disabled AND u.credential_state='active' AND (strpos(lower(u.name),lower($2))>0 OR strpos(lower(u.nickname),lower($2))>0)
      ORDER BY u.id LIMIT $3 OFFSET $4`,
      p,
      q.replace(/^@/, ''),
      limit + 1,
      offset,
    )
    return { items: rows.slice(0, limit), next: rows.length > limit ? offset + limit : null }
  },
}
export const reads: Endpoint[] = [inbox, context, changes, members]
