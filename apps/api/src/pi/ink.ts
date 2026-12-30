import { createCanvas } from '@napi-rs/canvas'
import type { ImageContent } from '@earendil-works/pi-ai'
import {
  inkRefs,
  penGeometry,
  penPrefix,
  penRuns,
  strokeData,
  type ChatData,
  type InkRef,
} from '@orbit/contracts'
import * as Y from 'yjs'
import { z } from 'zod'
import { id } from '../context.ts'
import { check, digest, one, Problem, type DB } from '../db.ts'
import { readSnapshot, type LiveDocs } from '../sources.ts'

const maxStrokes = 2048
const maxPoints = 150000
const tooLarge = '笔迹范围过大，请框选一部分再识别'
const changed = '笔迹已变更，请重新选择'
export const inkSelection = z.strictObject({
  resource: id,
  strokes: z.array(z.string().min(1).max(128)).min(1).max(maxStrokes),
})
export const inkReference = inkSelection.extend({ fingerprint: z.string().regex(/^[a-f0-9]{64}$/) })

type Stroke = ReturnType<typeof strokeData>
type Ink = { ref: InkRef; strokes: Stroke[] }

export const hasVisibleInk = (s: Y.Map<unknown>) => penRuns(s)?.length !== 0

// Resolve only freehand geometry. Neither labels, hidden fields nor pixels
// from the browser window can be included in the image.
export function readInk(doc: Y.Doc, resource: number, selection?: string[]): Ink {
  const shapes = doc.getMap('shapes')
  const ids = selection ? [...selection] : []
  if (!selection)
    shapes.forEach((s, id) => {
      if (s instanceof Y.Map && s.get('kind') === 'pen' && hasVisibleInk(s)) ids.push(id)
    })
  check(ids.length, 409, '这块白板没有手写笔迹')
  check(ids.length <= maxStrokes, 413, tooLarge)
  check(new Set(ids).size === ids.length, 400, '请勿重复选择笔迹')
  let count = 0
  const strokes = ids.sort().map((id) => {
    const s = shapes.get(id)
    check(s instanceof Y.Map && s.get('kind') === 'pen', 409, changed)
    const runs = penRuns(s)
    check(runs?.length !== 0, 409, changed)
    const origin = s.get('at')
    check(
      id.length > 0 && id.length <= 128 && Number.isFinite(origin?.x) && Number.isFinite(origin?.y),
      409,
      '笔迹数据不完整，请重新框选',
    )
    const clipped = runs ? penGeometry(origin, runs) : undefined
    // A cut pen has no fallback to its original geometry. Only the remaining
    // disconnected paths can reach the renderer or preview fingerprint.
    const points = clipped ? clipped.points : s.get('points')
    for (const path of clipped?.paths ?? [points]) {
      check(
        Array.isArray(path) && path.length >= 2 && path.length % 2 === 0,
        409,
        '笔迹数据不完整，请重新框选',
      )
      count += path.length / 2
      check(count <= maxPoints, 413, tooLarge)
      check(path.every(Number.isFinite), 409, '笔迹坐标无效，请重新框选')
    }
    return strokeData(id, clipped?.at ?? origin, points, clipped?.paths)
  })
  return { ref: { resource, strokes: ids, fingerprint: digest(JSON.stringify(strokes)) }, strokes }
}

export async function resolveInk(
  db: DB,
  live: LiveDocs,
  p: number,
  request: Omit<InkRef, 'fingerprint'> & { fingerprint?: string },
) {
  const { resource, strokes, fingerprint } = request
  const name = p + ':' + resource
  const room = live(name)
  const { snapshot } = await one(
    db,
    "SELECT CASE WHEN $3 THEN NULL ELSE snapshot END AS snapshot FROM resources WHERE project=$1 AND id=$2 AND kind='canvas'",
    [p, resource, !!room],
  )
  const ink = readSnapshot(live(name) ?? room, snapshot, (doc) => readInk(doc, resource, strokes))
  check(!fingerprint || fingerprint === ink.ref.fingerprint, 409, changed)
  return ink
}

// A provider may still be streaming when a collaborator uses the eraser.
// Watch only the shapes actually shared, without cancelling for other edits.
function observeInk(doc: Y.Doc, invalidate: () => void) {
  const map = doc.getMap('shapes')
  const ids = new Set<string>()
  const change: Parameters<typeof map.observeDeep>[0] = (events) => {
    for (const event of events) {
      if (!(event instanceof Y.YMapEvent)) continue
      if (event.target === map) {
        for (const id of event.keysChanged) if (ids.has(id)) return invalidate()
      } else if (ids.has(String(event.path[0]))) {
        for (const k of event.keysChanged)
          if (k === 'at' || k === 'kind' || k === 'points' || k.startsWith(penPrefix))
            return invalidate()
      }
    }
  }
  map.observeDeep(change)
  return { ids, stop: () => map.unobserveDeep(change) }
}

// Chat history remains visible to its author. A model may reuse a transcript
// only while every stroke it depended on still has the same geometry.
export function inkContext(db: DB, live: LiveDocs, p: number) {
  const admitted = new Map<string, InkRef>()
  const unavailable = new Set<string>()
  const observers = new Map<Y.Doc, ReturnType<typeof observeInk>>()
  let expired = false
  const key = (r: InkRef) => r.resource + ':' + r.fingerprint
  function remember({ resource, strokes, fingerprint }: InkRef) {
    const ref = { resource, strokes, fingerprint }
    admitted.set(key(ref), ref)
  }
  async function include(data: ChatData) {
    const refs = inkRefs(data)
    // Earlier multi-board responses did not carry per-board fingerprints.
    if (!refs.length)
      return !data.sources?.some((s) => s.kind === 'canvas' && /^手写笔迹 · \d+ 笔$/.test(s.snippet))
    for (const ref of refs) {
      const k = key(ref)
      if (unavailable.has(k)) return false
      if (admitted.has(k)) continue
      try {
        await resolveInk(db, live, p, ref)
      } catch (e) {
        if (!(e instanceof Problem)) throw e
        unavailable.add(k)
        return false
      }
    }
    for (const ref of refs) remember(ref)
    return true
  }
  async function verify(controller?: AbortController) {
    for (const ref of admitted.values()) {
      try {
        await resolveInk(db, live, p, ref)
      } catch (e) {
        if (e instanceof Problem) expired = true
        throw e
      }
      const doc = live(p + ':' + ref.resource)
      if (!doc || !controller) continue
      let observer = observers.get(doc)
      if (!observer) {
        observer = observeInk(doc, () => {
          expired = true
          controller.abort()
        })
        observers.set(doc, observer)
      }
      for (const id of ref.strokes) observer.ids.add(id)
    }
  }
  function close() {
    for (const observer of observers.values()) observer.stop()
    observers.clear()
  }
  function bind(data: ChatData) {
    // Include indirectly quoted ink as well. Otherwise a follow-up summary
    // could silently put an erased answer back in context two turns later.
    const extra = Array.from(admitted.values()).filter((ref) => !data.ink || key(ref) !== key(data.ink))
    if (extra.length) data.inkSources = extra
  }
  return {
    remember,
    include,
    verify,
    bind,
    close,
    get error() {
      return expired ? changed : undefined
    },
  }
}

export async function renderInk({ strokes }: Ink): Promise<ImageContent> {
  const lines = strokes.flatMap(({ x, y, points, rest }) =>
    [points, ...(rest ?? [])].map((points) => ({ x, y, points })),
  )
  let left = Infinity,
    top = Infinity,
    right = -Infinity,
    bottom = -Infinity
  for (const { x, y, points } of lines)
    for (let i = 0; i < points.length; i += 2) {
      const px = x + points[i],
        py = y + points[i + 1]
      left = Math.min(left, px)
      right = Math.max(right, px)
      top = Math.min(top, py)
      bottom = Math.max(bottom, py)
    }
  // Transform to image coordinates before drawing, even for distant or
  // negative canvas coordinates. Never allocate based on unbounded input.
  const span = Math.max(right - left, bottom - top, 1)
  check(Number.isFinite(span) && span <= 12000, 413, tooLarge)
  const scale = Math.min(4, 1536 / span)
  const padding = 32
  const canvas = createCanvas(
    Math.ceil((right - left) * scale) + 2 * padding,
    Math.ceil((bottom - top) * scale) + 2 * padding,
  )
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.lineWidth = Math.max(1.4, 3 * scale)
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.strokeStyle = '#172033'
  for (const { x, y, points } of lines) {
    ctx.beginPath()
    const px = (i: number) => padding + (x + points[i] - left) * scale
    const py = (i: number) => padding + (y + points[i + 1] - top) * scale
    ctx.moveTo(px(0), py(0))
    if (points.length === 2) ctx.lineTo(px(0) + 0.01, py(0))
    for (let i = 2; i < points.length; i += 2) ctx.lineTo(px(i), py(i))
    ctx.stroke()
  }
  const png = await canvas.encode('png')
  return { type: 'image', mimeType: 'image/png', data: png.toString('base64') }
}
