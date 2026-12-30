import * as Y from 'yjs'
import type { Hit } from '@orbit/contracts'
import { type Context, member, param } from './context.ts'
import { many, type DB } from './db.ts'
import { canvasEntries, readSnapshot, type LiveDocs } from './sources.ts'
import { z } from 'zod'

export function page<T>(items: T[], offset = 0, size = 24) {
  return {
    items: items.slice(offset, offset + size),
    total: items.length,
    next: offset + size < items.length ? offset + size : null,
  }
}
// Pi only needs the numeric IDs used by its tools. Keep browser addresses
// out of the context sent to a model.
export async function search(...args: Parameters<typeof searchWithKeys>): Promise<Hit[]> {
  const hits = await searchWithKeys(...args)
  return hits.map(({ publicId: _key, ...hit }) => hit)
}

export async function searchWithKeys(
  db: DB,
  live: LiveDocs,
  p: number,
  query: string,
  resource?: number,
  include = { tasks: true, doc: true, canvas: true },
  visible: (text: string) => string = (text) => text,
) {
  const hits: (Hit & { publicId: string })[] = []
  const q = query.trim().toLowerCase()
  const matches = (value: string) => value.toLowerCase().includes(q)
  const snippet = (value: string) => {
    const start = Math.max(0, value.toLowerCase().indexOf(q) - 48)
    return value.slice(start, start + 180)
  }
  if (!resource && include.tasks) {
    const tasks = await many(
      db,
      'SELECT id,public_id AS "publicId",num,title,description,acceptance,version FROM tasks WHERE project=$1 AND deleted IS NULL ORDER BY num DESC',
      p,
    )
    for (const t of tasks) {
      const value = visible([t.description, t.acceptance].join('\n'))
      const title = visible(t.title)
      if (matches('#' + t.num + ' ' + title) || matches(value))
        hits.push({
          kind: 'task',
          id: t.id,
          publicId: t.publicId,
          num: t.num,
          name: title,
          snippet: snippet(value),
          revision: t.version,
        })
    }
  }
  const kinds = (['doc', 'canvas'] as const).filter((k) => include[k])
  if (!kinds.length) return hits
  const rows = await many(
    db,
    'SELECT id,public_id AS "publicId",name,kind,revision,CASE WHEN $4 THEN snapshot END AS snapshot FROM resources WHERE project=$1 AND ($2::int IS NULL OR id=$2) AND kind=ANY($3::text[]) ORDER BY id',
    p,
    resource || null,
    kinds,
    !!q || !!resource,
  )
  for (const { id, publicId, kind, name: rawName, revision, snapshot } of rows) {
    const name = visible(rawName)
    const base = { id, publicId, kind, name, revision }
    if (matches(name) && !resource) hits.push({ ...base, snippet: '' })
    if (!q && !resource) continue
    readSnapshot(live(p + ':' + id), snapshot, (doc) => {
      function add(source: string, value: string) {
        if (!value.trim() || !matches(value)) return
        if (resource) {
          for (let i = 0; i < value.length; i += 1200)
            hits.push({ ...base, source, snippet: value.slice(i, i + 1200) })
        } else hits.push({ ...base, source, snippet: snippet(value) })
      }
      if (kind === 'doc') {
        const text = doc.getText('source')
        let index = 0
        for (const line of text.toString().split('\n')) {
          const safe = visible(line)
          if (safe.trim() && matches(safe)) {
            const pos = Y.createRelativePositionFromTypeIndex(text, index + line.search(/\S/)).item
            if (pos) add('d-' + pos.client + '-' + pos.clock, safe)
          }
          index += line.length + 1
        }
      } else for (const item of canvasEntries(doc)) add(item.source, visible(item.text))
    })
  }
  return hits
}
export function searchRoutes({ app, db }: Context, live: LiveDocs) {
  app.get('/api/projects/:p/search', async (req) => {
    const p = param(req)
    await member(db, p, req.user.id)
    const { q, offset } = z
      .object({ q: z.string().default(''), offset: z.coerce.number().int().nonnegative().default(0) })
      .parse(req.query)
    // Only the human-facing search may include shared files without a Pi file grant.
    const files: Hit[] = q.trim()
      ? await many(
          db,
          `
      SELECT id,public_id AS "publicId",name,CASE WHEN kind='folder' THEN 'folder' ELSE 'file' END AS kind,
      '' AS snippet,coalesce(current_version,0) AS revision FROM project_files
      WHERE project=$1 AND trashed IS NULL AND strpos(lower(name), lower($2))>0 ORDER BY updated DESC`,
          p,
          q.trim(),
        )
      : []
    return page([...files, ...(await searchWithKeys(db, live, p, q))], offset, 50)
  })
}
