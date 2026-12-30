import type { TrashedProject } from '@orbit/contracts'
import { z } from 'zod'
import type { collab } from '../collab.ts'
import { type Context, id, identity, member, param } from '../context.ts'
import { type DB, check, many, one, transaction } from '../db.ts'
import { collect } from '../files/storage.ts'
import { audit, onFailure } from '../security/audit.ts'
import { proof, reauthenticate } from '../security/reauth.ts'
import { projectEvent } from './audit.ts'

const restore = proof.extend({ version: id }).strict()
const confirm = restore.extend({ name: z.string().min(1).max(100) })
const actions = [
  ['trash', '/api/projects/:p/trash', '项目移入回收站'],
  ['restore', '/api/project-trash/:p/restore', '从回收站恢复项目'],
  ['purge', '/api/project-trash/:p/purge', '永久删除项目'],
] as const

async function suspend(c: DB, p: number) {
  // Restoration preserves members and roles, never the authority of an old
  // invite, handover, agent credential or Pi transmission confirmation.
  await c.query('UPDATE invites SET revoked=now() WHERE project=$1 AND revoked IS NULL', [p])
  await c.query(
    "UPDATE handovers SET status='cancelled',finished=now() WHERE project=$1 AND status='pending'",
    [p],
  )
  await c.query('UPDATE agent_grants SET revoked=now() WHERE project=$1 AND revoked IS NULL', [p])
  await c.query('DELETE FROM pi_receivers WHERE project=$1', [p])
  await c.query("SELECT pg_notify('orbit_trash',$1)", [String(p)])
}

// Keep the project locked and present until its children have been removed.
// Document, task and file triggers still refer to the parent during deletion.
async function purge(c: DB, p: number) {
  // Enqueue the physical objects in the same transaction. Restored versions
  // share the original object. Never unlink bytes another project still uses.
  await c.query(
    `INSERT INTO file_cleanup(storage)
     SELECT DISTINCT v.storage FROM file_versions v JOIN project_files f ON f.id=v.file
     WHERE f.project=$1 AND NOT EXISTS (
       SELECT FROM file_versions other JOIN project_files target ON target.id=other.file
       WHERE other.storage=v.storage AND target.project<>$1
     )
     ON CONFLICT DO NOTHING`,
    [p],
  )
  await c.query('DELETE FROM operation_keys WHERE project=$1', [p])
  await c.query('DELETE FROM agent_operations WHERE project=$1', [p])
  await c.query('DELETE FROM handovers WHERE project=$1', [p])
  await c.query('DELETE FROM conversations WHERE project=$1', [p])
  await c.query('DELETE FROM space_messages WHERE project=$1', [p])
  await c.query('DELETE FROM space_receipts WHERE project=$1', [p])
  await c.query('DELETE FROM task_links WHERE project=$1', [p])
  await c.query('DELETE FROM task_files WHERE project=$1', [p])
  await c.query('DELETE FROM project_files WHERE project=$1', [p])
  await c.query('DELETE FROM comments USING tasks t WHERE task=t.id AND t.project=$1', [p])
  await c.query('DELETE FROM task_events USING tasks t WHERE task=t.id AND t.project=$1', [p])
  await c.query('DELETE FROM tasks WHERE project=$1', [p])
  await c.query(
    `DELETE FROM document_replies USING document_notes n JOIN resources r ON r.id=n.resource
     WHERE thread=n.id AND r.project=$1`,
    [p],
  )
  await c.query('DELETE FROM document_notes USING resources r WHERE resource=r.id AND r.project=$1', [p])
  await c.query('DELETE FROM document_versions USING resources r WHERE resource=r.id AND r.project=$1', [
    p,
  ])
  await c.query('DELETE FROM resources WHERE project=$1', [p])
  await c.query('DELETE FROM project_events WHERE project=$1', [p])
  await c.query('DELETE FROM agent_grants WHERE project=$1', [p])
  // Keep platform usage totals, but detach them from the project and model.
  await c.query(
    `UPDATE ai_calls SET project=NULL,model=NULL,
     result=CASE WHEN result='执行中' THEN '生成已取消' ELSE result END WHERE project=$1`,
    [p],
  )
  await c.query('DELETE FROM project_pi WHERE project=$1', [p])
  await c.query('DELETE FROM ai_models WHERE project=$1', [p])
  await c.query('DELETE FROM ai_connections WHERE project=$1', [p])
  return one(c, 'DELETE FROM projects WHERE id=$1 AND deleted_at IS NOT NULL RETURNING id', [p])
}

export function projectTrash(ctx: Context, live: Awaited<ReturnType<typeof collab>>) {
  const { db, app } = ctx
  app.get('/api/project-trash', async (req): Promise<{ items: TrashedProject[] }> => ({
    items: await many(
      db,
      `SELECT p.id,p.public_id AS "publicId",p.name,p.version,p.archived,p.deleted_at AS "deletedAt",
         (SELECT count(*)::int FROM project_members WHERE project=p.id AND left_at IS NULL) AS members
       FROM projects p WHERE p.owner=$1 AND p.deleted_at IS NOT NULL
       ORDER BY p.deleted_at DESC,p.id DESC`,
      req.user.id,
    ),
  }))
  for (const [action, url, label] of actions) {
    app.post(url, async (req) => {
      const p = param(req),
        uid = req.user.id,
        deleting = action === 'trash'
      const event = projectEvent(req, p, label)
      const result = await onFailure(db, event, async () => {
        const input = action === 'restore' ? restore.parse(req.body) : confirm.parse(req.body)
        const verify = (project: { name: string; version: number }) => {
          check(project.version === input.version, 409, '项目状态已变化，请刷新后重新确认')
          if ('name' in input) check(project.name === input.name, 400, '请输入完整的项目名称')
        }
        const run = () =>
          transaction(db, async (c) => {
            await reauthenticate(c, req, deleting ? {} : input)
            check((await identity(c, req.sid, true)).id === uid, 401)
            const project = await one(
              c,
              `SELECT name,version FROM projects
               WHERE id=$1 AND owner=$2 AND (deleted_at IS NULL)=$3 FOR UPDATE`,
              [p, uid, deleting],
            )
            verify(project)
            if (action === 'purge') {
              const row = await purge(c, p)
              await audit(c, event)
              return row
            }
            if (deleting) await suspend(c, p)
            // Rotate both room identity and membership version in each
            // direction, without resetting the previous archive state.
            await c.query(
              `UPDATE project_members SET access_epoch=access_epoch+1,version=version+1
               WHERE project=$1 AND left_at IS NULL`,
              [p],
            )
            const row = await one(
              c,
              `UPDATE projects SET deleted_at=CASE WHEN $2 THEN now() ELSE NULL END,
                epoch=epoch+1,version=version+1 WHERE id=$1 RETURNING id,version`,
              [p, deleting],
            )
            await audit(c, event)
            return row
          })
        if (!deleting) return run()
        // Do not interrupt a room for an unauthorized or stale request.
        verify(await member(db, p, uid, true))
        await reauthenticate(db, req, input)
        return live.quiesce(p, run)
      })
      if (deleting) ctx.closeProject(p)
      if (action === 'purge') {
        // A cleanup outage must not make an already committed purge look
        // reversible. Remaining queue entries survive a service restart.
        await collect(db).catch(() => console.warn('文件清理队列暂不可用，下次清理时重试'))
      }
      return result
    })
  }
}
