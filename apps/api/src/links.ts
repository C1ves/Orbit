import { z } from 'zod'
import { internalPath, linkKeys, type LinkIds } from '@orbit/contracts'
import { check, one } from './db.ts'
import type { Context } from './context.ts'

// On a cold navigation the client has no board yet. Resolve only the path
// keys, without loading content or sending the visitor's search or chat state.
const query = z.strictObject({
  path: z
    .string()
    .max(512)
    .regex(/^\/p\/[^?#]+$/),
})

export function webLinks({ app, db }: Context) {
  app.get('/api/links/resolve', async (req) => {
    const { path } = query.parse(req.query)
    const keys = linkKeys(path)
    const route = internalPath(path, () => 1)
    const [, project, view] = route.split('/')
    check(/^\d+$/.test(project) && Object.keys(keys).length)
    // A random key is an address, never a grant. Constrain each lookup to
    // the same active membership, including when two valid links are mixed.
    const row = await one(
      db,
      `SELECT p.id AS project, t.id AS task, r.id AS resource, f.id AS file
       FROM projects p JOIN project_members m ON m.project=p.id
       LEFT JOIN tasks t ON t.project=p.id AND t.public_id=$4 AND t.deleted IS NULL
       LEFT JOIN resources r ON r.project=p.id AND r.public_id=$5 AND r.kind=$6
       LEFT JOIN project_files f ON f.project=p.id AND f.public_id=$7 AND (f.kind='folder')=$8
       WHERE m.uid=$1 AND m.left_at IS NULL AND p.deleted_at IS NULL
        AND (p.public_id=$2 OR ($2::text IS NULL AND p.id=$3))`,
      [
        req.user.id,
        keys.project,
        project,
        keys.task,
        keys.resource,
        view,
        keys.file ?? keys.folder,
        !!keys.folder,
      ],
    )
    const ids: LinkIds = { project: row.project }
    for (const kind of ['task', 'resource', 'file', 'folder'] as const) {
      if (!keys[kind]) continue
      const id = row[kind === 'folder' ? 'file' : kind]
      check(id)
      ids[kind] = id
    }
    return { ids }
  })
}
