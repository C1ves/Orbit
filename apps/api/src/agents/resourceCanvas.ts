import * as Y from 'yjs'
import { canPreview } from '@orbit/contracts'
import { z } from 'zod'
import { id, source } from '../context.ts'
import { one, many } from '../db.ts'
import { page } from '../search.ts'
import { canvasEntries, readSnapshot } from '../sources.ts'
import type { Endpoint, Operation } from './endpoint.ts'
import { exampleLink, objectLink, placeLink, pagination, visibleText } from './resourceUtils.ts'

type ObjectSummary = {
  source: string
  kind: 'note' | 'text' | 'rect' | 'ellipse' | 'pen' | 'arrow' | 'image'
  x: number
  y: number
  width?: number
  height?: number
  text?: string
  image?: { file: number; versionId: number; link?: string }
}
const coordinate = (n: unknown) => (typeof n === 'number' && Number.isFinite(n) ? n : undefined)

function objects(doc: Y.Doc, op: Operation) {
  const labels = new Map(canvasEntries(doc).map((item) => [item.source, item.text]))
  const items: ObjectSummary[] = []
  doc.getMap('shapes').forEach((value, key) => {
    if (!(value instanceof Y.Map) || !source.safeParse(key).success) return
    const kind = value.get('kind') ?? 'note'
    if (!['note', 'text', 'rect', 'ellipse', 'arrow', 'pen', 'image'].includes(kind)) return
    const at = value.get('at')
    if (!at && !labels.has(key)) return // deleted ink keeps a tombstone to allow undo
    const item: ObjectSummary = {
      source: key,
      kind,
      x: coordinate(at?.x) ?? 0,
      y: coordinate(at?.y) ?? 0,
      width: coordinate(value.get('w')),
      height: coordinate(value.get('h')),
    }
    const text = labels.get(key)
    if (text) item.text = visibleText(op, text)
    if (kind === 'image') {
      if (!op.scopes.has('files:read')) return
      const file = id.safeParse(value.get('file')).data
      const version = id.safeParse(value.get('version')).data
      if (!file || !version) return
      item.image = { file, versionId: version }
    }
    items.push(item)
  })
  return items.sort((a, b) => a.y - b.y || a.x - b.x || a.source.localeCompare(b.source))
}

// A canvas is edited directly via a shared Y.Map. Never treat an embedded
// ID as proof that the linked file still exists or belongs to this project.
async function visibleObjects(op: Operation, items: ObjectSummary[]) {
  const versions = items.flatMap((item) => (item.image ? [item.image.versionId] : []))
  if (!versions.length) return items
  const rows = await many(
    op.c,
    `SELECT v.file,v.id,v.mime,f.public_id AS "publicId" FROM file_versions v JOIN project_files f ON v.file=f.id WHERE f.project=$1 AND f.trashed IS NULL AND f.kind='image' AND v.id=ANY($2::int[])`,
    op.p,
    versions,
  )
  const allowed = new Map(rows.filter((r) => canPreview('image', r.mime)).map((row) => [row.id, row]))
  return items.filter((item) => {
    if (!item.image) return true
    const { file, versionId: version } = item.image
    const grant = allowed.get(version)
    if (grant?.file !== file) return false
    item.image.link = placeLink(op, { file, version }, grant.publicId)
    return true
  })
}

export const getCanvas: Endpoint = {
  method: 'GET',
  path: '/canvases/:resource',
  operationId: 'getCanvas',
  summary: '按阅读顺序分页读取对象摘要。source 定位对象，已授权且可用的图片返回文件版本链接。',
  scopes: ['canvases:read'],
  query: z.strictObject({ ...pagination, source: source.optional() }),
  example: {
    id: 18,
    name: '签到动线',
    revision: 5,
    link: exampleLink('canvas/18'),
    items: [],
    next: null,
    total: 0,
  },
  async run(op) {
    const { resource } = op.params
    const { offset, limit, source } = op.query
    const row = await one(
      op.c,
      `SELECT public_id AS "publicId",name,revision,snapshot FROM resources WHERE project=$1 AND id=$2 AND kind='canvas'`,
      [op.p, resource],
    )
    const all = readSnapshot(op.live(op.p + ':' + resource), row.snapshot, (doc) => objects(doc, op))
    const items = await visibleObjects(
      op,
      all.filter((item) => !source || item.source === source),
    )
    const result = page(items, offset, limit)
    return {
      id: resource,
      name: visibleText(op, row.name),
      revision: row.revision,
      link: objectLink(op, 'canvas', resource, row.publicId),
      ...result,
      items: result.items.map((item) => ({
        ...item,
        link: objectLink(op, 'canvas', resource, row.publicId, item.source),
      })),
    }
  },
}
