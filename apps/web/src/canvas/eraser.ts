import { Line } from 'konva/lib/shapes/Line'
import { penGeometry, retainRuns, type PenRun, type Span } from '@orbit/contracts'
import type { Point, Shape } from './model'

export const penTension = 0.32
export const eraserRadius = (pointer: string) => (pointer === 'touch' ? 15 : 10)
// Committed point arrays are immutable. A near miss should not flatten
// the same long stroke on every coalesced pointer sample.
const curves = new WeakMap<number[], PenRun[]>()

// Use the same curves as Drawing.vue. Convert only a candidate for erasure,
// then keep those clipped polylines straight so their ends can never curl back
// into an erased area. Long straight segments need no resampling.
export function penCurve(points: number[]): PenRun[] {
  const cached = curves.get(points)
  if (cached) return cached
  if (points.length < 2 || points.length % 2 || !points.every(Number.isFinite)) return []
  if (points.every((v, i) => v === points[i % 2])) {
    const [x, y] = points
    return [{ start: 0, points: [x, y, x + 0.01, y] }]
  }
  if (points.length === 4) return [{ start: 0, points }]
  const line = new Line({ points, tension: penTension })
  const handles: number[] = line.getTensionPoints()
  line.destroy()
  const path = points.slice(0, 2)
  function curve(bx: number, by: number, cx: number, cy: number, x: number, y: number) {
    const ax = path[path.length - 2],
      ay = path[path.length - 1]
    // Bound the interpolation error by the maximum second derivative.
    const bend = Math.max(
      Math.hypot(ax - 2 * bx + cx, ay - 2 * by + cy),
      Math.hypot(bx - 2 * cx + x, by - 2 * cy + y),
    )
    const n = Math.min(64, Math.max(1, Math.ceil(Math.sqrt(bend * 5))))
    for (let j = 1; j < n; j++) {
      const t = j / n,
        s = 1 - t
      path.push(
        s * s * s * ax + 3 * s * t * (s * bx + t * cx) + t * t * t * x,
        s * s * s * ay + 3 * s * t * (s * by + t * cy) + t * t * t * y,
      )
    }
    path.push(x, y)
  }
  function cap(u: number, v: number, x: number, y: number) {
    curve(
      (path[path.length - 2] + 2 * u) / 3,
      (path[path.length - 1] + 2 * v) / 3,
      (x + 2 * u) / 3,
      (y + 2 * v) / 3,
      x,
      y,
    )
  }
  cap(handles[0], handles[1], handles[2], handles[3])
  for (let i = 4; i < handles.length - 2; i += 6)
    curve(handles[i], handles[i + 1], handles[i + 2], handles[i + 3], handles[i + 4], handles[i + 5])
  cap(
    handles[handles.length - 2],
    handles[handles.length - 1],
    points[points.length - 2],
    points[points.length - 1],
  )
  const runs = [{ start: 0, points: path }]
  curves.set(points, runs)
  return runs
}

// Clip an ink segment against the round-ended sweep between consecutive
// pointer samples. A single rapid move can cross several thin strokes.
function swept(a: Point, b: Point, r: number) {
  const vx = b.x - a.x,
    vy = b.y - a.y,
    size = Math.hypot(vx, vy)
  const ux = size ? vx / size : 0,
    uy = size ? vy / size : 0
  return (x: number, y: number, dx: number, dy: number, length: number) => {
    let lo = 1,
      hi = 0
    function disc(cx: number, cy: number) {
      const qx = cx - x,
        qy = cy - y
      const perp = (qx * dy - qy * dx) / length
      const d = r * r - perp * perp
      if (d <= 0) return
      const axis = (qx * dx + qy * dy) / length,
        reach = Math.sqrt(d)
      lo = Math.min(lo, (axis - reach) / length)
      hi = Math.max(hi, (axis + reach) / length)
    }
    disc(a.x, a.y)
    if (size) {
      disc(b.x, b.y)
      let near = 0,
        far = 1
      function slab(pos: number, delta: number, min: number, max: number) {
        if (Math.abs(delta) < 1e-10) {
          if (pos < min || pos > max) far = -1
          return
        }
        const u = (min - pos) / delta,
          v = (max - pos) / delta
        near = Math.max(near, Math.min(u, v))
        far = Math.min(far, Math.max(u, v))
      }
      slab((x - a.x) * ux + (y - a.y) * uy, dx * ux + dy * uy, 0, size)
      slab((y - a.y) * ux - (x - a.x) * uy, dy * ux - dx * uy, -r, r)
      if (far > near) {
        lo = Math.min(lo, near)
        hi = Math.max(hi, far)
      }
    }
    lo = Math.max(0, lo)
    hi = Math.min(1, hi)
    if (hi - lo > 1e-8) return { lo, hi }
  }
}

export function eraseRuns(runs: PenRun[], from: Point, to: Point, radius: number) {
  const cut = swept(from, to, radius)
  const keep: Span[] = []
  let hit = false
  for (const { start, points } of runs) {
    let distance = start,
      left = start
    for (let i = 2; i < points.length; i += 2) {
      const x = points[i - 2],
        y = points[i - 1]
      const dx = points[i] - x,
        dy = points[i + 1] - y
      const length = Math.hypot(dx, dy)
      if (!length) continue
      const gap = cut(x, y, dx, dy, length)
      if (gap) {
        hit = true
        const end = distance + length * gap.lo
        if (end - left > 1e-7) keep.push({ start: left, end })
        left = distance + length * gap.hi
      }
      distance += length
    }
    if (distance - left > 1e-7) keep.push({ start: left, end: distance })
  }
  return hit ? retainRuns(runs, keep) : runs
}

export type EraseChange = { original: Shape; runs: PenRun[]; preview?: Shape }
export function eraseSweep(
  shapes: Shape[],
  changes: Map<string, EraseChange>,
  from: Point,
  to: Point,
  radius: number,
) {
  const left = Math.min(from.x, to.x) - radius,
    top = Math.min(from.y, to.y) - radius
  const right = Math.max(from.x, to.x) + radius,
    bottom = Math.max(from.y, to.y) + radius
  let changed = false
  for (const shape of shapes) {
    if (shape.kind !== 'pen') continue
    const previous = changes.get(shape.id)
    if (previous && !previous.preview) continue
    const s = previous?.preview ?? shape
    const margin = s.paths ? 0 : Math.max(s.w, s.h) * penTension
    if (
      s.at.x > right + margin ||
      s.at.x + s.w < left - margin ||
      s.at.y > bottom + margin ||
      s.at.y + s.h < top - margin
    )
      continue
    const original = previous?.original ?? shape
    const origin = original.pen?.origin ?? original.at
    const local = (p: Point) => ({ x: p.x - origin.x, y: p.y - origin.y })
    const current = previous?.runs ?? original.pen?.runs ?? penCurve(original.points)
    const runs = eraseRuns(current, local(from), local(to), radius)
    if (runs === current) continue
    const preview = runs.length ? { ...original, ...penGeometry(origin, runs) } : undefined
    changes.set(shape.id, { original, runs, preview })
    changed = true
  }
  return changed
}
