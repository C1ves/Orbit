import * as Y from 'yjs'
import type { Source } from '@orbit/contracts'
import { check, one, type DB } from './db.ts'
export type LiveDocs = (name: string) => Y.Doc | undefined

// A room can be ahead of its snapshot. Do not apply older bytes to a live
// document, and never destroy a room owned by the collaboration server.
export function readSnapshot<T>(
  active: Y.Doc | undefined,
  snapshot: Uint8Array | null,
  read: (doc: Y.Doc) => T,
): T {
  const doc = active ?? new Y.Doc()
  try {
    if (!active && snapshot) Y.applyUpdate(doc, snapshot)
    return read(doc)
  } finally {
    if (!active) doc.destroy()
  }
}

export type CanvasLabel = 'note' | 'text' | 'rect' | 'ellipse'
// Match the text-bearing shapes in Drawing.vue. Lines and freehand strokes have no label.
function canvasLabel(shape: unknown): { kind: CanvasLabel; text: string } | undefined {
  if (!(shape instanceof Y.Map)) return
  const kind: unknown = shape.get('kind') ?? 'note'
  if (kind !== 'text' && kind !== 'note' && kind !== 'rect' && kind !== 'ellipse') return
  return { kind, text: shape.get('text')?.toString() ?? '' }
}
export function canvasEntries(doc: Y.Doc) {
  const items: { source: string; kind: CanvasLabel; text: string; x: number; y: number }[] = []
  doc.getMap('shapes').forEach((shape, source) => {
    if (!(shape instanceof Y.Map)) return
    const label = canvasLabel(shape)
    if (!label?.text.trim()) return
    const at = shape.get('at')
    items.push({ source, ...label, x: Number(at?.x) || 0, y: Number(at?.y) || 0 })
  })
  return items.sort((a, b) => a.y - b.y || a.x - b.x || a.source.localeCompare(b.source))
}

function original(doc: Y.Doc, source: string, kind: string) {
  if (kind === 'canvas') {
    const shape = doc.getMap('shapes').get(source)
    return canvasLabel(shape)?.text
  }
  const [, client, clock] = source.split('-')
  if (!client || !clock) return
  const text = doc.getText('source')
  const item = { client: Number(client), clock: Number(clock) }
  const pos = Y.createAbsolutePositionFromRelativePosition(
    Y.createRelativePositionFromJSON({ tname: 'source', item }),
    doc,
  )
  if (!pos || pos.type !== text) return
  const found = Y.createRelativePositionFromTypeIndex(text, pos.index).item
  if (found?.client !== item.client || found.clock !== item.clock) return
  const str = text.toString()
  return str.slice(str.lastIndexOf('\n', Math.max(0, pos.index - 1)) + 1).split('\n')[0]
}
export async function checkSource(db: DB, live: LiveDocs, p: number, l: Source & { text?: string }) {
  const current = live(p + ':' + l.resource)
  const row = await one(
    db,
    'SELECT kind,CASE WHEN $3 THEN NULL ELSE snapshot END AS snapshot FROM resources WHERE project=$1 AND id=$2',
    [p, l.resource, !!current],
  )
  readSnapshot(current, row.snapshot, (doc) => {
    const content = original(doc, l.source, row.kind)
    check(
      content !== undefined && (!l.text || content.includes(l.text)),
      409,
      '来源已移除或变更，请重新选择',
    )
  })
}
