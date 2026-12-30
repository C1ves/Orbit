import { roomIdentity, type Board, type ProjectPull } from '@orbit/contracts'
import { type Context, member, param } from '../context.ts'
import { type DB, digest, many, one, transaction } from '../db.ts'
import { links, listing } from '../files/catalog.ts'
import { maxFileBytes } from '../files/storage.ts'
import { projectTasks } from '../tasks.ts'
import { pending } from './lifecycle.ts'
import { roster } from './members.ts'

async function boardHeader(c: DB, p: number, uid: number): Promise<Omit<Board, 'tasks' | 'resources'>> {
  const project = await member(c, p, uid)
  const members = await roster(c, p)
  return {
    project,
    members: members.filter((u) => !u.left_at),
    former: members
      .filter((u) => u.left_at)
      .map((u) => ({ id: u.id, name: u.name, left_at: u.left_at })),
    transfer: await pending(c, p),
    links: await many(
      c,
      'SELECT task,resource,source FROM task_links WHERE project=$1 ORDER BY ref_id',
      p,
    ),
  }
}
async function resources(c: DB, p: number, ids?: number[]): Promise<Board['resources']> {
  if (ids && !ids.length) return []
  return many(
    c,
    `SELECT id,public_id AS "publicId",kind,name,revision FROM resources
     WHERE project=$1 AND ($2::int[] IS NULL OR id=ANY($2)) ORDER BY id`,
    p,
    ids,
  )
}
export async function projectBoard(c: DB, p: number, uid: number): Promise<Board> {
  return {
    ...(await boardHeader(c, p, uid)),
    resources: await resources(c, p),
    tasks: await projectTasks(c, p, uid),
  }
}

const stamp = (value: unknown) => digest(JSON.stringify(value))
function changes<T extends { id: number }>(ids: number[], put: T[]) {
  if (!ids.length) return undefined
  const present = new Set(put.map((row) => row.id))
  return { put, remove: ids.filter((id) => !present.has(id)) }
}

// A cursor is a consistency check, never an access token. The identity,
// project and permissions are obtained again for every request. Small sets
// such as the roster are fingerprinted as a whole (including timeouts).
function cursorFor(scope: string, since: string, head: string, links: string) {
  return [since, head, links, stamp([1, scope, since, head, links])].join('.')
}
function parse(scope: string, watermark: string, cursor: unknown) {
  if (typeof cursor !== 'string' || !/^\d{1,19}(?:\.[0-9a-f]{64}){3}$/.test(cursor)) return
  const [since, head, links] = cursor.split('.')
  if (BigInt(since) > BigInt(watermark) || cursor !== cursorFor(scope, since, head, links)) return
  return { since, head, links, base: cursor }
}

export function projectSync({ app, db }: Context) {
  app.get('/api/projects/:p/sync', async (req): Promise<ProjectPull> => {
    const p = param(req),
      uid = req.user.id
    const { cursor: requested } = req.query as { cursor?: string }
    return transaction(db, async (c) => {
      await c.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY')
      const header = await boardHeader(c, p, uid)
      const attachments = { links: await links(c, p), maxBytes: await maxFileBytes(c, p) }
      const scope = [header.project.publicId, roomIdentity(uid, header.project)].join(':')
      const { watermark } = await one(
        c,
        'SELECT coalesce(max(stamp),0)::text AS watermark FROM desktop_changes WHERE project=$1',
        [p],
      )
      const head = stamp(header),
        refs = stamp(attachments)
      const cursor = cursorFor(scope, watermark, head, refs)
      const previous = parse(scope, watermark, requested)
      const rows =
        previous &&
        (await many(
          c,
          'SELECT kind,item FROM desktop_changes WHERE project=$1 AND stamp>$2 ORDER BY stamp LIMIT 5001',
          p,
          previous.since,
        ))
      if (!previous || !rows || rows.length > 5000) {
        return {
          cursor,
          board: { ...header, resources: await resources(c, p), tasks: await projectTasks(c, p, uid) },
          files: { ...attachments, entries: await listing(c, p) },
        }
      }
      const ids = (kind: string): number[] => rows.filter((r) => r.kind === kind).map((r) => r.item)
      const tasks = ids('task'),
        docs = ids('resource'),
        files = ids('file')
      return {
        cursor,
        base: previous.base,
        header: previous.head === head ? undefined : header,
        attachments: previous.links === refs ? undefined : attachments,
        tasks: changes(tasks, await projectTasks(c, p, uid, tasks)),
        resources: changes(docs, await resources(c, p, docs)),
        files: changes(files, await listing(c, p, files)),
      }
    })
  })
  // Seed the local room with the same Yjs identities used by live collaboration.
  // It must never be rebuilt from exported Markdown: that would duplicate text.
  app.get('/api/projects/:p/resources/:r/snapshot', async (req, reply) => {
    const p = param(req),
      r = param(req, 'r')
    const row = await transaction(db, async (c) => {
      await c.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY')
      await member(c, p, req.user.id)
      return one(c, 'SELECT public_id, revision, snapshot FROM resources WHERE project=$1 AND id=$2', [
        p,
        r,
      ])
    })
    return reply
      .header('X-Orbit-Resource', row.public_id)
      .header('X-Orbit-Revision', String(row.revision))
      .header('Content-Disposition', 'attachment')
      .type('application/octet-stream')
      .send(row.snapshot ?? Buffer.from([0, 0]))
  })
}
