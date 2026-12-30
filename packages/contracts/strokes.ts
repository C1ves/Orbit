// After an erasure store only the surviving polylines. "start" measures
// distance along the original stroke, so concurrent edits share a coordinate
// system even when they removed different vertices.
export type PenRun = { start: number; points: number[] }
export const penPrefix = 'ink:'
export type Span = { start: number; end: number }

export function runSpan({ start, points }: PenRun): Span {
  let end = start
  for (let i = 2; i < points.length; i += 2)
    end += Math.hypot(points[i] - points[i - 2], points[i + 1] - points[i - 1])
  return { start, end }
}

// Intersect a stroke with ordered, disjoint ranges. Never connect two sides
// of a gap, even when both cuts occurred between the same two input samples.
export function retainRuns(runs: PenRun[], spans: Span[]): PenRun[] {
  const result: PenRun[] = []
  let j = 0
  for (const { start, points } of runs) {
    let distance = start
    let active: number[] | undefined
    for (let i = 2; i < points.length && j < spans.length; i += 2) {
      const x = points[i - 2],
        y = points[i - 1]
      const dx = points[i] - x,
        dy = points[i + 1] - y
      const length = Math.hypot(dx, dy)
      if (!length) continue
      const end = distance + length
      while (j < spans.length && spans[j].start < end) {
        const span = spans[j]
        const a = Math.max(distance, span.start),
          b = Math.min(end, span.end)
        if (b > a + 1e-8) {
          if (!active) {
            active = [x + dx * ((a - distance) / length), y + dy * ((a - distance) / length)]
            result.push({ start: a, points: active })
          }
          if (b === end) active.push(points[i], points[i + 1])
          else active.push(x + dx * ((b - distance) / length), y + dy * ((b - distance) / length))
        }
        if (span.end > end) break
        active = undefined
        j++
      }
      distance = end
    }
  }
  return result
}

type PenFields = { keys(): IterableIterator<string>; get(name: string): unknown }
export function penVersions(fields: PenFields) {
  return Array.from(fields.keys())
    .filter((k) => k.startsWith(penPrefix))
    .sort()
}

// Each Yjs gesture replaces only the versions it observed. If two people
// erase the same stroke concurrently, keep only what both left on the board.
// A missing version means a legacy/unmodified pen. An empty result is gone.
export function penRuns(fields: PenFields, keys = penVersions(fields)): PenRun[] | undefined {
  let runs: PenRun[] | undefined
  for (const key of keys) {
    const next = fields.get(key)
    if (
      !Array.isArray(next) ||
      !next.length ||
      !next.every(
        (r) =>
          r &&
          Number.isFinite(r.start) &&
          r.start >= 0 &&
          Array.isArray(r.points) &&
          r.points.length >= 4 &&
          !(r.points.length % 2) &&
          r.points.every(Number.isFinite),
      )
    )
      return []
    runs = runs ? retainRuns(runs, next.map(runSpan)) : next
  }
  return runs
}

// Use the same tight bounds in the canvas, Pi's renderer and the client
// fingerprint. The storage origin stays fixed as the first point is erased.
export function penGeometry(origin: { x: number; y: number }, runs: PenRun[]) {
  let left = Infinity,
    top = Infinity,
    right = -Infinity,
    bottom = -Infinity
  for (const { points } of runs)
    for (let i = 0; i < points.length; i += 2) {
      left = Math.min(left, points[i])
      top = Math.min(top, points[i + 1])
      right = Math.max(right, points[i])
      bottom = Math.max(bottom, points[i + 1])
    }
  const paths = runs.map((r) => r.points.map((v, i) => v - (i % 2 ? top : left)))
  return {
    at: { x: origin.x + left, y: origin.y + top },
    w: right - left || 1,
    h: bottom - top || 1,
    points: paths[0],
    paths,
  }
}

export function strokeData(
  id: string,
  at: { x: number; y: number },
  points: number[],
  paths?: number[][],
) {
  return { id, x: at.x, y: at.y, points, ...(paths && paths.length > 1 ? { rest: paths.slice(1) } : {}) }
}
