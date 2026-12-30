import { randomUUID } from '../shared/uuid.ts'
import { shallowRef, onBeforeUnmount, ref } from 'vue'
import * as Y from 'yjs'
import { penGeometry, penPrefix, penRuns, penVersions, type PenRun } from '@orbit/contracts'
import type { EraseChange } from './eraser'
export type Point = { x: number; y: number }
export type Kind = 'note' | 'text' | 'rect' | 'ellipse' | 'arrow' | 'pen'
export type Tool = Kind | 'pointer' | 'hand' | 'box' | 'place' | 'eraser'
type Geometry = {
  id: string
  at: Point
  w: number
  h: number
  fill: string
  text: string
  points: number[]
  paths?: number[][]
  pen?: { origin: Point; runs: PenRun[]; versions: string[] }
}
export type ImageShape = Geometry & { kind: 'image'; file: number; version: number }
export type Shape = (Geometry & { kind: Kind }) | ImageShape
export const palette = ['#ffec9e', '#c7edda', '#c4e0ff', '#e3d6ff', '#ffd3cc']
export const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)
export const bounds = (a: Point, b: Point) => ({
  x: Math.min(a.x, b.x),
  y: Math.min(a.y, b.y),
  width: Math.abs(a.x - b.x),
  height: Math.abs(a.y - b.y),
})
export function shape(kind: Kind, at: Point, fill: string): Shape {
  return {
    kind,
    id: randomUUID(),
    at,
    fill,
    w: kind === 'note' ? 206 : 188,
    h: kind === 'text' ? 78 : kind === 'note' ? 158 : 108,
    text: '',
    points: [],
  }
}
export function readShape(value: Y.Map<unknown>, id: string): Shape {
  const at = value.get('at') as Point
  if (value.get('kind') === 'image') {
    return {
      id,
      kind: 'image',
      at,
      w: Number(value.get('w')),
      h: Number(value.get('h')),
      file: value.get('file') as number,
      version: value.get('version') as number,
      fill: '',
      text: '',
      points: [],
    }
  }
  const s: Shape = {
    id,
    kind: value.get('kind') as Kind,
    at,
    w: Number(value.get('w')),
    h: Number(value.get('h')),
    fill: String(value.get('fill')),
    text: value.get('text')?.toString() || '',
    points: value.get('points') as number[],
  }
  if (s.kind === 'pen') {
    const versions = penVersions(value)
    const runs = penRuns(value, versions)
    if (!at || runs?.length === 0) return { ...s, w: 0, h: 0, points: [] }
    if (runs) {
      return { ...s, ...penGeometry(at, runs), pen: { origin: at, runs, versions } }
    }
  }
  return s
}

function writeCut(obj: Y.Map<unknown>, version: string, runs: PenRun[], observed: string[]) {
  obj.delete('points')
  for (const key of observed) obj.delete(key)
  if (!runs.length) {
    // Removing the parent Y.Map would discard a concurrent peer's cut on
    // undo. Keep only the pen identifier and an empty version, no geometry.
    for (const key of ['at', 'w', 'h', 'fill', 'text']) obj.delete(key)
  }
  obj.set(version, runs)
}

export function applyErasures(doc: Y.Doc, changes: Map<string, EraseChange>) {
  const map = doc.getMap<Y.Map<unknown>>('shapes')
  const version = penPrefix + randomUUID()
  doc.transact(() => {
    for (const [id, { original, runs }] of changes) {
      const obj = map.get(id)
      if (!obj || obj.get('kind') !== 'pen') continue
      // A move from another member must not be overwritten on pointer-up.
      const at = obj.get('at') as Point,
        origin = original.pen?.origin ?? original.at
      if (at && (at.x !== origin.x || at.y !== origin.y)) continue
      writeCut(obj, version, runs, original.pen?.versions ?? [])
    }
  })
}
export function useShapes(doc: Y.Doc) {
  const map = doc.getMap<Y.Map<unknown>>('shapes')
  const manager = new Y.UndoManager(map, { captureTimeout: 350 })
  const shapes = shallowRef<Shape[]>([]),
    canUndo = ref(false),
    canRedo = ref(false)
  function history() {
    canUndo.value = manager.canUndo()
    canRedo.value = manager.canRedo()
  }
  manager.on('stack-item-added', history)
  manager.on('stack-item-popped', history)
  function load() {
    shapes.value = Array.from(map.entries())
      .filter(([, m]) => m instanceof Y.Map)
      .map(([id, v]) => readShape(v, id))
      .filter(
        (s) =>
          s.at &&
          Number.isFinite(s.at.x) &&
          Number.isFinite(s.at.y) &&
          s.w > 0 &&
          s.h > 0 &&
          Array.isArray(s.points) &&
          (s.kind !== 'image' ||
            (Number.isSafeInteger(s.file) &&
              s.file > 0 &&
              Number.isSafeInteger(s.version) &&
              s.version > 0)),
      )
      .sort((a, b) => a.id.localeCompare(b.id))
  }
  map.observeDeep(load)
  load()
  onBeforeUnmount(() => {
    map.unobserveDeep(load)
    manager.destroy()
  })
  function add(s: Shape) {
    manager.stopCapturing()
    const obj = new Y.Map<unknown>()
    const { id, text, kind, at, w, h, fill, points } = s
    for (const [key, value] of Object.entries({ kind, at, w, h })) obj.set(key, value)
    // The authenticated URL and image data belong to the viewer, never to Yjs.
    if (s.kind === 'image') {
      obj.set('file', s.file)
      obj.set('version', s.version)
      map.set(id, obj)
      return
    }
    obj.set('fill', fill)
    if (s.pen && s.paths) {
      // A copy is a new stroke with its own local origin.
      obj.set(
        penPrefix + randomUUID(),
        s.pen.runs.map(({ start }, i) => ({ start, points: s.paths![i] })),
      )
    } else obj.set('points', points)
    obj.set('text', new Y.Text(text))
    map.set(id, obj)
  }
  function updateImage(s: ImageShape, version: number) {
    const current = map.get(s.id)
    if (
      !current ||
      current.get('kind') !== 'image' ||
      current.get('file') !== s.file ||
      current.get('version') !== s.version ||
      s.version === version
    )
      return
    manager.stopCapturing()
    current.set('version', version)
    manager.stopCapturing()
  }
  function set(id: string, key: 'at' | 'fill', value: Point | string) {
    manager.stopCapturing()
    if (key === 'at' && typeof value !== 'string') {
      const s = shapes.value.find((s) => s.id === id)
      if (s?.pen)
        value = { x: s.pen.origin.x + (value.x - s.at.x), y: s.pen.origin.y + (value.y - s.at.y) }
    }
    map.get(id)?.set(key, value)
  }
  function erase(changes: Map<string, EraseChange>) {
    if (!changes.size) return
    manager.stopCapturing()
    applyErasures(doc, changes)
    manager.stopCapturing()
  }
  function resize(shape: Shape) {
    const current = map.get(shape.id)
    if (!current) return
    manager.stopCapturing()
    doc.transact(() => {
      current.set('at', shape.at)
      current.set('w', shape.w)
      current.set('h', shape.h)
    })
  }
  function remove(ids: string[]) {
    manager.stopCapturing()
    doc.transact(() => {
      const version = penPrefix + randomUUID()
      for (const id of ids) {
        const obj = map.get(id)
        if (obj?.get('kind') === 'pen') writeCut(obj, version, [], penVersions(obj))
        else map.delete(id)
      }
    })
    manager.stopCapturing()
  }
  // Replace only the changed range, so concurrent inserts outside it survive.
  function edit(id: string, next: string, contentHeight: number) {
    const obj = map.get(id)
    const text = obj?.get('text')
    if (!obj || !(text instanceof Y.Text)) return
    const old = text.toString()
    if (old === next) return
    let i = 0,
      end = 0
    while (i < Math.min(next.length, old.length) && next[i] === old[i]) i++
    while (end < Math.min(next.length, old.length) - i && next.at(-end - 1) === old.at(-end - 1)) end++
    doc.transact(() => {
      text.delete(i, old.length - end - i)
      text.insert(i, next.slice(i, next.length - end))
      // Grow free text with its lines in the same undo step. Preserve manually
      // arranged boxes and cap very long pastes to keep the canvas navigable.
      if (obj.get('kind') === 'text') {
        const height = Math.min(318, contentHeight)
        if (height > Number(obj.get('h'))) obj.set('h', height)
      }
    })
  }
  return {
    shapes,
    add,
    updateImage,
    set,
    resize,
    remove,
    erase,
    edit,
    canUndo,
    canRedo,
    undo: () => manager.undo(),
    redo: () => manager.redo(),
  }
}
