import { checkSource, type LiveDocs } from './sources.ts'
import { comments } from './comments.ts'
import { convertDiscussion, fromDiscussion } from './discussionTasks.ts'
import { validAssignee, create, mutate, lock, existing } from './taskWrites.ts'
import { check, one, many, transaction, type DB } from './db.ts'
import { writeMember, type Context, param, member, once, link } from './context.ts'

export async function createTask(
  c: DB,
  live: LiveDocs,
  p: number,
  uid: number,
  b: ReturnType<typeof create.parse> | ReturnType<typeof fromDiscussion.parse>,
) {
  const project = await member(c, p, uid)
  check(!project.archived, 409, '项目已归档')
  check(!b.assignee || project.manage || b.assignee === uid, 403, '普通成员只能指派给自己')
  const insert = () => insertTask(c, live, p, uid, b)
  return 'discussion' in b
    ? convertDiscussion(c, p, uid, b, insert)
    : once(c, p, uid, 'create', b, insert)
}
export async function insertTask(
  c: DB,
  live: LiveDocs,
  p: number,
  uid: number,
  b: Omit<ReturnType<typeof create.parse>, 'key'>,
) {
  await validAssignee(c, p, b.assignee)
  if (b.link) {
    await checkSource(c, live, p, b.link)
    const prev = await existing(c, p, b.link)
    if (prev) return { id: prev, reused: true }
  }
  const { num } = await one(
    c,
    'UPDATE projects SET next_num=next_num+1 WHERE id=$1 RETURNING next_num-1 AS num',
    [p],
  )
  const task = await one(
    c,
    `INSERT INTO tasks(project,num,title,description,acceptance,assignee,due)
 VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
    [p, num, b.title, b.description, b.acceptance, b.assignee, b.due],
  )
  await c.query(
    "INSERT INTO task_events(task,version,actor,action,current) VALUES($1,1,$2,'create','todo')",
    [task.id, uid],
  )
  if (b.message) {
    const origin = await one(
      c,
      "SELECT thread,m.id AS message,uid,'Pi · '||to_char(created,'YYYY-MM-DD') AS label FROM chat_messages m JOIN conversations d ON d.id=m.thread WHERE m.id=$1 AND uid=$2 AND project=$3 AND role='assistant'",
      [b.message, uid, p],
    )
    await c.query('UPDATE tasks SET origin=$1 WHERE id=$2', [origin, task.id])
  }
  if (b.link)
    await c.query('INSERT INTO task_links VALUES($1,$2,$3,$4)', [
      p,
      b.link.resource,
      b.link.source,
      task.id,
    ])
  return task
}

// Both the board and incremental task refresh expose a Pi link only to its
// owner. A deleted conversation leaves the shared task and its label intact.
export function projectTasks(db: DB, p: number, uid: number, tasks?: number[]) {
  if (tasks && !tasks.length) return Promise.resolve([])
  return many(
    db,
    `SELECT id,public_id AS "publicId",num,title,description,acceptance,assignee,due::text,state,version,archived,
       CASE WHEN t.origin->>'uid'=($2::int)::text AND EXISTS (
         SELECT FROM conversations c WHERE c.uid=$2 AND c.project=$1 AND c.id=(t.origin->>'thread')::int
       ) THEN origin ELSE origin-'thread'-'message' END AS origin,
       (SELECT count(*)::int FROM comments WHERE task=t.id) AS comments
     FROM tasks t WHERE project=$1 AND deleted IS NULL AND ($3::int[] IS NULL OR id=ANY($3))
     ORDER BY num DESC`,
    p,
    uid,
    tasks,
  )
}

export function tasks(ctx: Context, live: LiveDocs) {
  const { app, db, notify } = ctx
  const root = '/api/projects/:p',
    base = root + '/tasks',
    item = base + '/:t'
  app.post(base, async (req) => {
    const p = param(req),
      uid = req.user.id,
      b =
        req.body && typeof req.body === 'object' && 'discussion' in req.body
          ? fromDiscussion.parse(req.body)
          : create.parse(req.body)
    const result = await transaction(db, async (c) => {
      await writeMember(c, p, uid, false, req.sid)
      return createTask(c, live, p, uid, b)
    })
    notify(p, result.id, req.headers['x-orbit-tab'])
    if ('discussion' in b) ctx.notifyFiles(p)
    return result
  })
  app.get(item + '/summary', async (req) => {
    const p = param(req),
      tid = param(req, 't')
    await member(db, p, req.user.id)
    return {
      tasks: await projectTasks(db, p, req.user.id, [tid]),
      links: await many(
        db,
        'SELECT task,resource,source FROM task_links WHERE project=$1 AND task=$2',
        p,
        tid,
      ),
    }
  })
  app.get(item, async (req) => {
    const p = param(req),
      t = param(req, 't')
    await member(db, p, req.user.id)
    await one(db, 'SELECT id FROM tasks WHERE project=$1 AND id=$2 AND deleted IS NULL', [p, t])
    return {
      events: await many(
        db,
        'SELECT e.*,g.name AS "agentName" FROM task_events e LEFT JOIN agent_grants g ON g.id=e.agent WHERE e.task=$1 ORDER BY e.version DESC',
        t,
      ),
      comments: await many(
        db,
        'SELECT e.*,g.name AS "agentName" FROM comments e LEFT JOIN agent_grants g ON g.id=e.agent WHERE e.task=$1 ORDER BY e.id',
        t,
      ),
    }
  })
  for (const method of ['PATCH', 'DELETE', 'POST'] as const)
    app.route({
      method,
      url: item + (method === 'POST' ? '/actions' : ''),
      async handler(req) {
        const p = param(req),
          uid = req.user.id,
          t = param(req, 't')
        const result = await transaction(db, async (c) => {
          // Approval and file publishing take the same project lock so an
          // acceptance always refers to a single committed set of revisions.
          const project = await writeMember(c, p, uid, method === 'POST' ? false : 'manage', req.sid)
          return mutate(c, p, t, uid, project.manage, method, req.body)
        })
        notify(p, t, req.headers['x-orbit-tab'])
        if (
          method === 'DELETE' ||
          (method === 'POST' && ['done', 'review', 'doing'].includes(result.state))
        )
          ctx.notifyFiles(p)
        return result
      },
    })
  comments(ctx, item)
  for (const method of ['POST', 'DELETE'] as const)
    app.route({
      method,
      url: item + '/links',
      async handler(req) {
        const p = param(req),
          t = param(req, 't'),
          b = link.parse(req.body)
        await transaction(db, async (c) => {
          await writeMember(c, p, req.user.id, false, req.sid)
          await lock(c, p, t)
          const prev = await existing(c, p, b)
          if (b.strict) check(prev === t, 409, '关联已变更，请重新核对')
          if (method === 'POST') {
            await checkSource(c, live, p, b)
            check(!prev || prev === t, 409, '来源已关联其他任务')
            if (!prev)
              await c.query('INSERT INTO task_links VALUES($1,$2,$3,$4)', [p, b.resource, b.source, t])
          } else
            await c.query('DELETE FROM task_links WHERE resource=$1 AND source=$2 AND task=$3', [
              b.resource,
              b.source,
              t,
            ])
        })
        notify(p, t, req.headers['x-orbit-tab'])
        return { ok: true }
      },
    })
}
