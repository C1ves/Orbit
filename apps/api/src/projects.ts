import { projectBoard, projectSync } from './project/sync.ts'
import { invitations } from './project/invites.ts'
import { membership } from './project/members.ts'
import { projectSettings } from './project/settings.ts'
import { z } from 'zod'
import * as Y from 'yjs'
import { check, one, transaction, type DB } from './db.ts'
import { type Context, param, name, once, key, identity, writeMember } from './context.ts'

const resource = z.object({ name, key, kind: z.enum(['doc', 'canvas']), content: z.string().optional() })
export function createResource(c: DB, p: number, uid: number, body: z.infer<typeof resource>) {
  return once(c, p, uid, 'resource', body, () => insertResource(c, p, uid, body))
}
export function insertResource(
  c: DB,
  p: number,
  uid: number,
  body: Omit<z.infer<typeof resource>, 'key'>,
) {
  const doc = new Y.Doc()
  if (body.kind === 'doc' && body.content) doc.getText('source').insert(0, body.content)
  const snapshot = Buffer.from(Y.encodeStateAsUpdate(doc))
  doc.destroy()
  return one(c, 'INSERT INTO resources(project,kind,name,snapshot) VALUES($1,$2,$3,$4) RETURNING id', [
    p,
    body.kind,
    body.name,
    snapshot,
  ])
}

export function projects(ctx: Context) {
  const { app, db, notify } = ctx
  invitations(ctx)
  membership(ctx)
  projectSettings(ctx)
  projectSync(ctx)
  const base = '/api/projects/:p'
  app.post('/api/projects', async (req) => {
    const body = z.object({ name, language: z.enum(['en', 'zh-CN']).optional() }).parse(req.body)
    return transaction(db, async (c) => {
      check((await identity(c, req.sid, true)).id === req.user.id, 401)
      const p = await one(c, 'INSERT INTO projects(name,owner) VALUES($1,$2) RETURNING id', [
        body.name,
        req.user.id,
      ])
      await c.query('INSERT INTO project_members(project,uid) VALUES($1,$2)', [p.id, req.user.id])
      await c.query(
        "INSERT INTO resources(project,kind,name) VALUES($1,'doc',$2),($1,'canvas',$3)",
        body.language === 'en' ? [p.id, 'Project overview', 'Ideas'] : [p.id, '项目说明', '灵感白板'],
      )
      return p
    })
  })
  app.get(base + '/board', async (req) => {
    const p = param(req)
    return transaction(db, async (c) => {
      await c.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY')
      return projectBoard(c, p, req.user.id)
    })
  })
  app.post(base + '/resources', async (req) => {
    const p = param(req),
      uid = req.user.id
    const body = resource.parse(req.body)
    const result = await transaction(db, async (c) => {
      await writeMember(c, p, uid, false, req.sid)
      return createResource(c, p, uid, body)
    })
    notify(p, undefined, req.headers['x-orbit-tab'])
    return result
  })
  app.patch(base + '/resources/:r', async (req) => {
    const p = param(req)
    const result = await transaction(db, async (c) => {
      await writeMember(c, p, req.user.id, false, req.sid)
      return one(c, 'UPDATE resources SET name=$1 WHERE project=$2 AND id=$3 RETURNING id', [
        z.object({ name }).parse(req.body).name,
        p,
        param(req, 'r'),
      ])
    })
    notify(p, undefined, req.headers['x-orbit-tab'])
    return result
  })
}
