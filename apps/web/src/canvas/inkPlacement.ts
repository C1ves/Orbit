import { strokeData, type InkRef } from '@orbit/contracts'
import { InkChanged } from '../assistant/handwriting'
import { shape, palette, type Shape } from './model'

// The fingerprint covers exactly the geometry that was sent. A collaborator
// changing another note does not invalidate it. Recheck after awaiting the digest.
function geometry(result: InkRef, lookup: Map<string, Shape>) {
  const pens = result.strokes.map((id) => {
    const s = lookup.get(id)
    if (s?.kind !== 'pen') throw new InkChanged()
    return s
  })
  const source = JSON.stringify(
    pens.map(({ id, at, points, paths }) => strokeData(id, at, points, paths)),
  )
  return { pens, source }
}
export async function checkedInk(result: InkRef, shapes: () => Map<string, Shape>) {
  const { source } = geometry(result, shapes())
  const bytes = new TextEncoder().encode(source)
  const digest = crypto.subtle
    ? new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
    : (await import('@noble/hashes/sha2.js')).sha256(bytes)
  const fingerprint = Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('')
  const current = geometry(result, shapes())
  if (fingerprint !== result.fingerprint || current.source !== source) throw new InkChanged()
  return current.pens
}

// All visible replies and the composer share one check per fingerprint.
// The caller discards the index whenever the whiteboard changes.
export function inkIndex(shapes: Shape[]) {
  const lookup = new Map(shapes.map((s) => [s.id, s]))
  const checks = new Map<string, Promise<boolean>>()
  function matches(ref: InkRef) {
    let pending = checks.get(ref.fingerprint)
    if (!pending) {
      pending = checkedInk(ref, () => lookup).then(
        () => true,
        () => false,
      )
      checks.set(ref.fingerprint, pending)
    }
    return pending
  }
  return { lookup, matches }
}

export function transcriptShape(key: string, text: string, pens: Shape[], shapes: Shape[]) {
  const left = Math.min(...pens.map((s) => s.at.x))
  const right = Math.max(...pens.map((s) => s.at.x + s.w))
  const bottom = Math.max(...pens.map((s) => s.at.y + s.h))
  const measure = document.createElement('canvas').getContext('2d')!
  measure.font = '20px "Microsoft YaHei", sans-serif'
  const lines = text.split('\n')
  const length = lines.reduce((longest, line) => Math.max(longest, measure.measureText(line).width), 0)
  const w = Math.min(520, Math.max(188, Math.ceil(length) + 32))
  const rows = lines.reduce(
    (n, line) => n + Math.max(1, Math.ceil(measure.measureText(line).width / (w - 30))),
    0,
  )
  const h = 24 + 30 * rows
  const x = left + (right - left - w) / 2
  let y = bottom + 24
  // Only move down past intervening objects. Never write over a sticky note.
  const obstacles = shapes
    .filter((s) => s.at.x + s.w + 12 > x && s.at.x < x + w + 12)
    .sort((a, b) => a.at.y - b.at.y)
  for (const s of obstacles) {
    if (s.at.y >= y + h + 12) break
    y = Math.max(y, s.at.y + s.h + 16)
  }
  return { ...shape('text', { x, y }, palette[0]), id: key, text, w, h }
}
