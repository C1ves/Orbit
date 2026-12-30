import { z } from 'zod'
import * as Y from 'yjs'
import { id } from '../context.ts'
import { check, many, Problem, type DB } from '../db.ts'
import { page } from '../search.ts'
import { canvasEntries, readSnapshot, type CanvasLabel, type LiveDocs } from '../sources.ts'
import type { TurnSources } from './taskFacts.ts'
import { hasVisibleInk, readInk, renderInk } from './ink.ts'

export const canvasQuery = z.object({
  resource: id.optional(),
  name: z.string().trim().max(100).optional(),
  all: z.boolean().optional(),
  offset: z.number().int().nonnegative().default(0),
})
export const visualCanvasQuery = canvasQuery.extend({
  textOnly: z.boolean().optional().describe('仅在用户明确要求忽略手写内容时开启。'),
  statistics: z.boolean().optional().describe('仅在用户询问对象数量时开启。'),
})

type Piece = {
  resource: number
  name: string
  revision: number
  source: string
  kind: CanvasLabel
  text: string
  part?: number
}

// Whiteboard discovery is independent of project search and its task pages.
// Restrict the SQL query to this project before touching any in-memory room.
export async function readCanvas(
  db: DB,
  live: LiveDocs,
  p: number,
  facts: TurnSources,
  current: number | undefined,
  query: z.infer<typeof visualCanvasQuery>,
  vision = false,
) {
  check(
    [query.resource, query.name, query.all].filter(Boolean).length <= 1,
    400,
    '请选择一个白板或查看全部白板',
  )
  const target = query.resource ?? (query.name || query.all ? undefined : current)
  const rows = await many(
    db,
    `SELECT id,name,revision,snapshot FROM resources WHERE project=$1 AND kind='canvas'
     AND ($2::int IS NULL OR id=$2) AND ($3::text IS NULL OR strpos(lower(name),lower($3))>0)
     ORDER BY id`,
    p,
    target,
    query.name,
  )
  check(rows.length || (!target && !query.name))
  const pieces: Piece[] = []
  let ink: ReturnType<typeof readInk> | undefined
  let limit: string | undefined
  function inkFailure(error: unknown) {
    if (!(error instanceof Problem)) throw error
    limit = error.message
  }
  const boards = rows.map(({ id, name, revision, snapshot }) =>
    readSnapshot(live(p + ':' + id), snapshot, (doc) => {
      const entries = canvasEntries(doc)
      for (const { source, kind, text } of entries) {
        for (let i = 0; i < text.length; i += 1200) {
          pieces.push({
            resource: id,
            name,
            revision,
            source,
            kind,
            text: text.slice(i, i + 1200),
            part: text.length > 1200 ? i / 1200 + 1 : undefined,
          })
        }
      }
      const shapes = doc.getMap('shapes')
      const graphics = { rect: 0, ellipse: 0, arrow: 0, pen: 0 }
      let objects = shapes.size
      for (const shape of shapes.values()) {
        if (!(shape instanceof Y.Map)) continue
        const type: unknown = shape.get('kind')
        if (type === 'pen' && !hasVisibleInk(shape)) {
          objects--
          continue
        }
        if (type === 'rect' || type === 'ellipse' || type === 'arrow' || type === 'pen') graphics[type]++
      }
      if (vision && !query.textOnly && !query.offset && rows.length === 1 && graphics.pen) {
        try {
          ink = readInk(doc, id)
        } catch (error) {
          inkFailure(error)
        }
      }
      return { resource: id, name, objects, withText: entries.length, graphics }
    }),
  )
  const result = page(pieces, query.offset, 8)
  for (const { resource, name, revision, source, text } of result.items)
    facts.add({ kind: 'canvas', id: resource, name, revision, source, snippet: text })
  // A malformed stroke or a very large board cannot be pictured safely.
  // Still return notes and labels, and tell the model which part is missing.
  let image: Awaited<ReturnType<typeof renderInk>> | undefined
  if (ink) {
    try {
      image = await renderInk(ink)
    } catch (error) {
      inkFailure(error)
    }
  }
  // Present a reading task to the model. Empty text arrays and object
  // counts are misleading when everything on the board is handwritten.
  const value =
    vision && !query.statistics
      ? {
          boards: boards.map(({ resource, name, graphics, objects }) => ({
            resource,
            name,
            ...(!objects ? { empty: true } : {}),
            ...(graphics.pen && !query.textOnly && !query.offset && !limit
              ? { handwriting: rows.length === 1 ? '见附图' : '按 resource 读取此白板' }
              : {}),
          })),
          ...(result.items.length ? { items: result.items } : {}),
          ...(result.next !== null ? { next: result.next } : {}),
        }
      : { boards, ...result }
  if (limit) return { value: { ...value, limits: limit } }
  if (ink && image) {
    const { ref } = ink
    const { name, revision } = rows[0]
    facts.add({
      kind: 'canvas',
      id: ref.resource,
      name,
      revision,
      source: ref.strokes[0],
      snippet: '手写笔迹 · ' + ref.strokes.length + ' 笔',
    })
    return { value, image, ref }
  }
  if (!vision && boards.some((board) => board.graphics.pen))
    return {
      value: {
        ...value,
        limits: '当前模型只能读取便签和文字框。手绘内容不能识别，可切换到支持识图的模型。',
      },
    }
  return { value }
}
