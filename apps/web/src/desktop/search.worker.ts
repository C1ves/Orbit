import * as Y from 'yjs'
import type { Hit, ProjectCopy } from '@orbit/contracts'
import { all, read } from './db'
import type { RoomData } from './rooms'

type Query = { scope: string; term: string; offset: number }
export type Results = { items: Hit[]; next: number | null; missing: number }

// Run in a short-lived worker. Only the current project's local copy and its
// Yjs journal are read. No duplicate index or plaintext export is persisted.
async function search({ scope, term, offset }: Query): Promise<Results> {
  const copy = await read<ProjectCopy>('copies', scope)
  if (!copy) throw Error('项目尚未缓存')
  const q = term.trim().toLowerCase()
  const matches = (value: string) => value.toLowerCase().includes(q)
  const items: Hit[] = []
  const limit = 50
  let seen = 0,
    missing = 0
  const add = (hit: Hit) => {
    if (seen++ < offset) return
    const first = Math.max(0, hit.snippet.toLowerCase().indexOf(q) - 48)
    hit.snippet = hit.snippet.slice(first, first + 180)
    items.push(hit)
  }
  const page = () => ({
    items: items.slice(0, limit),
    next: items.length > limit ? offset + limit : null,
    missing,
  })
  if (q)
    for (const f of copy.files.entries
      .filter((f) => !f.trashed && matches(f.name))
      .sort((a, b) => b.updated.localeCompare(a.updated))) {
      add({
        kind: f.kind === 'folder' ? 'folder' : 'file',
        id: f.id,
        publicId: f.publicId,
        name: f.name,
        revision: f.version ?? 0,
        snippet: '',
      })
      if (items.length > limit) return page()
    }
  for (const t of copy.board.tasks) {
    const snippet = t.description + '\n' + t.acceptance
    if (matches('#' + t.num + ' ' + t.title) || matches(snippet))
      add({
        id: t.id,
        publicId: t.publicId,
        kind: 'task',
        name: t.title,
        num: t.num,
        snippet,
        revision: t.version,
      })
    if (items.length > limit) return page()
  }
  for (const r of copy.board.resources) {
    const base = {
      id: r.id,
      publicId: r.publicId,
      kind: r.kind,
      name: r.name,
      revision: r.revision ?? 0,
    }
    if (matches(r.name)) add({ ...base, snippet: '' })
    if (items.length > limit) return page()
    if (!q) continue
    const key = scope + 'r/' + r.publicId + '/'
    const [snapshot, updates] = await Promise.all([
      read<RoomData>('rooms', key),
      all<Uint8Array>('updates', key),
    ])
    if (!snapshot && !updates.length) {
      missing++
      continue
    }
    const doc = new Y.Doc()
    try {
      if (snapshot) Y.applyUpdate(doc, snapshot.bytes)
      if (updates.length) Y.applyUpdate(doc, Y.mergeUpdates(updates))
      if (r.kind === 'doc') {
        const body = doc.getText('source')
        let index = 0
        for (const line of body.toString().split('\n')) {
          if (line.trim() && matches(line)) {
            const pos = Y.createRelativePositionFromTypeIndex(body, index + line.search(/\S/)).item
            if (pos) add({ ...base, source: 'd-' + pos.client + '-' + pos.clock, snippet: line })
            if (items.length > limit) return page()
          }
          index += line.length + 1
        }
      } else {
        const shapes: { text: string; source: string; x: number; y: number }[] = []
        doc.getMap('shapes').forEach((shape, source) => {
          if (
            !(shape instanceof Y.Map) ||
            !['note', 'text', 'ellipse', 'rect'].includes(shape.get('kind') ?? 'note')
          )
            return
          const text = shape.get('text')?.toString() ?? ''
          if (!text.trim() || !matches(text)) return
          const at = shape.get('at')
          shapes.push({ source, text, x: Number(at?.x) || 0, y: Number(at?.y) || 0 })
        })
        for (const s of shapes.sort(
          (a, b) => a.y - b.y || a.x - b.x || a.source.localeCompare(b.source),
        )) {
          add({ ...base, source: s.source, snippet: s.text })
          if (items.length > limit) return page()
        }
      }
    } catch {
      missing++
    } finally {
      doc.destroy()
    }
  }
  return page()
}
self.onmessage = (event: MessageEvent<Query>) => {
  void search(event.data).then(
    (results) => self.postMessage(results),
    () => self.postMessage(null),
  )
}
