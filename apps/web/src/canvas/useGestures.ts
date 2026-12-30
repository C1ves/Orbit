import { ref, shallowRef, triggerRef, watch, type Ref } from 'vue'
import type { Room } from '../editors/useRoom'
import type { useViewport } from './useViewport'
import { bounds, distance, shape, type Point, type Shape, type Tool, type useShapes } from './model'
import { eraserRadius, eraseSweep, type EraseChange } from './eraser'

export function useGestures(
  room: Room,
  viewport: ReturnType<typeof useViewport>,
  model: ReturnType<typeof useShapes>,
  tool: Ref<Tool>,
  selected: Ref<string[]>,
  fill: Ref<string>,
  hit: (p: Point) => string | undefined,
  startEdit: (s: Shape) => void,
) {
  const { local, world, offset, scale, zoom } = viewport
  const ghost = shallowRef<Shape>(),
    box = ref<ReturnType<typeof bounds>>()
  const pointers = new Map<number, Point>()
  const cursor = shallowRef<{ x: number; y: number; radius: number }>()
  const erasing = shallowRef<Map<string, EraseChange>>()
  let previous: Point | undefined
  function eraseAt(screen: Point, pointer: string) {
    const radius = eraserRadius(pointer)
    cursor.value = { ...screen, radius }
    if (!erasing.value) return
    const p = world(screen)
    if (previous && previous.x === p.x && previous.y === p.y) return
    if (eraseSweep(model.shapes.value, erasing.value, previous ?? p, p, radius / scale.value + 1.5))
      triggerRef(erasing)
    previous = p
  }
  function leave() {
    cursor.value = undefined
    room.provider.setAwarenessField('point', null)
  }
  let start: Point | undefined, origin: Point, screen: Point, held: Shape | undefined
  let pinch: { length: number; scale: number; center: Point } | undefined
  let last = 0,
    tapId = '',
    tapTime = 0,
    previewTap = false
  const midpoint = (a: Point, b: Point) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })
  function down(e: PointerEvent) {
    const stylus =
      tool.value !== 'hand' && e.pointerType === 'pen' && (e.button === 5 || !!(e.buttons & 32))
    if (e.button !== 0 && !stylus) return
    // A tap can synthesize a mouse down after pointerup. That event would
    // immediately blur the note editor we just opened at the tapped position.
    if (e.pointerType === 'touch' && e.cancelable) e.preventDefault()
    const host = e.currentTarget as HTMLElement
    host.focus({ preventScroll: true })
    host.setPointerCapture(e.pointerId)
    screen = local(e)
    pointers.set(e.pointerId, screen)
    if (pointers.size > 1) {
      const [a, b] = pointers.values()
      pinch = { length: distance(a, b) || 1, scale: scale.value, center: world(midpoint(a, b)) }
      clear()
      return
    }
    start = world(screen)
    origin = offset.value
    if (tool.value === 'eraser' || stylus) {
      selected.value = []
      erasing.value = new Map()
      eraseAt(screen, e.pointerType)
      return
    }
    if (tool.value === 'place') {
      const s = model.shapes.value.find((s) => selected.value.includes(s.id))
      if (s) model.set(s.id, 'at', { x: start.x - s.w / 2, y: start.y - s.h / 2 })
      tool.value = 'pointer'
      clear()
      return
    }
    if (tool.value === 'pointer') {
      const id = hit(screen)
      held = model.shapes.value.find((s) => s.id === id)
      if (!held) {
        selected.value = []
        return
      }
      if (e.shiftKey) {
        selected.value = selected.value.includes(held.id)
          ? selected.value.filter((k) => k !== held!.id)
          : [...selected.value, held.id]
        clear()
        return
      }
      selected.value = [held.id]
      if (tapId === held.id && Date.now() - tapTime < 390) {
        if (held.kind === 'image') {
          // Starting a drag just after selecting a picture is not a double tap.
          previewTap = true
          tapId = ''
          return
        }
        startEdit(held)
        clear()
        tapId = ''
        return
      }
      tapTime = Date.now()
      tapId = held.id
    } else if (tool.value !== 'hand' && tool.value !== 'box') {
      ghost.value = shape(tool.value, start, fill.value)
      if (tool.value === 'pen') ghost.value.points = [0, 0]
      if (tool.value === 'arrow') ghost.value.points = [0, 0, 1, 1]
    }
  }
  function move(e: PointerEvent) {
    const pos = local(e)
    if (pointers.has(e.pointerId)) pointers.set(e.pointerId, pos)
    if (pinch && pointers.size >= 2) {
      const [a, b] = pointers.values()
      zoom((pinch.scale * distance(a, b)) / pinch.length, midpoint(a, b), pinch.center)
      return
    }
    const p = world(pos)
    if (erasing.value && pointers.has(e.pointerId)) {
      // Collect high-frequency pen samples as well as the final pointer event.
      for (const sample of e.getCoalescedEvents?.() ?? []) eraseAt(local(sample), e.pointerType)
      eraseAt(pos, e.pointerType)
    } else if (tool.value === 'eraser' && !pointers.size) eraseAt(pos, e.pointerType)
    else if (start && pointers.has(e.pointerId)) {
      if (held) {
        if (held.kind === 'image') {
          if (!ghost.value && distance(pos, screen) < 4) return
          previewTap = false
          tapId = ''
        }
        ghost.value = { ...held, at: { x: held.at.x + p.x - start.x, y: held.at.y + p.y - start.y } }
      } else if (tool.value === 'box') box.value = bounds(start, p)
      else if (ghost.value) {
        const s = ghost.value,
          rect = bounds(start, p)
        if (s.kind === 'arrow' || s.kind === 'pen') {
          const next = [p.x - start.x, p.y - start.y]
          ghost.value = { ...s, points: s.kind === 'arrow' ? [0, 0, ...next] : [...s.points, ...next] }
        } else if (distance(start, p) > 12)
          ghost.value = {
            ...s,
            at: { x: rect.x, y: rect.y },
            w: Math.max(90, rect.width),
            h: Math.max(78, rect.height),
          }
      } else offset.value = { x: origin.x + pos.x - screen.x, y: origin.y + pos.y - screen.y }
    }
    if (performance.now() - last > 33) {
      last = performance.now()
      room.provider.setAwarenessField('point', p)
      if (held && ghost.value)
        room.provider.setAwarenessField('drag', { id: held.id, ...ghost.value.at })
    }
  }
  function clear() {
    if (held) room.provider.setAwarenessField('drag', null)
    start = undefined
    previewTap = false
    held = undefined
    ghost.value = undefined
    box.value = undefined
    erasing.value = undefined
    previous = undefined
    cursor.value = undefined
  }
  watch(
    tool,
    () => {
      if (erasing.value || cursor.value) clear()
      if (tool.value === 'eraser') selected.value = []
    },
    { flush: 'sync' },
  )
  function up(e: PointerEvent) {
    if (!pointers.delete(e.pointerId)) return
    if (pointers.size < 2) pinch = undefined
    if (!start) return
    if (e.type !== 'pointerup') {
      clear()
      return
    }
    if (erasing.value) {
      const pos = local(e)
      eraseAt(pos, e.pointerType)
      model.erase(erasing.value)
      clear()
      if (e.pointerType !== 'touch' && tool.value === 'eraser') eraseAt(pos, e.pointerType)
      return
    }
    const s = ghost.value
    if (previewTap && held) {
      startEdit(held)
    } else if (box.value) {
      const b = box.value
      selected.value = model.shapes.value
        .filter(
          (o) =>
            o.at.x <= b.x + b.width &&
            o.at.x + o.w >= b.x &&
            o.at.y <= b.y + b.height &&
            o.at.y + o.h >= b.y,
        )
        .map((o) => o.id)
      tool.value = 'pointer'
    } else if (s && held) model.set(held.id, 'at', s.at)
    else if (s) {
      if (s.kind === 'arrow' || s.kind === 'pen') {
        // A tap is a dot in handwriting. Only a click-created connector
        // needs a default horizontal length.
        if (s.kind === 'pen' && s.points.length === 2) s.points = [0, 0, 0.1, 0.1]
        if (s.kind === 'arrow' && s.points.length === 4 && s.points[2] === 1) s.points = [0, 0, 145, 0]
        let x1 = 0,
          x2 = 0,
          y1 = 0,
          y2 = 0
        for (let i = 0; i < s.points.length; i += 2) {
          x1 = Math.min(x1, s.points[i])
          x2 = Math.max(x2, s.points[i])
          y1 = Math.min(y1, s.points[i + 1])
          y2 = Math.max(y2, s.points[i + 1])
        }
        s.at = { x: s.at.x + x1, y: s.at.y + y1 }
        s.w = x2 - x1 || 1
        s.h = y2 - y1 || 1
        s.points = s.points.map((v, i) => v - (i % 2 ? y1 : x1))
      }
      if (s.kind !== 'arrow' && s.kind !== 'pen' && distance(local(e), screen) < 12) {
        // The default size extends down and right of the pointer. Pan just enough
        // to keep the newly inserted shape clear of the tools near an edge.
        const { width, height } = viewport.size
        const x = s.at.x * scale.value + offset.value.x
        const y = s.at.y * scale.value + offset.value.y
        const maxX = width - 16 - s.w * scale.value
        const maxY = height - (width > 740 ? 80 : 144) - s.h * scale.value
        offset.value = {
          x: offset.value.x + Math.max(width > 740 ? 80 : 16, Math.min(x, maxX)) - x,
          y: offset.value.y + Math.max(16, Math.min(y, maxY)) - y,
        }
      }
      model.add(s)
      selected.value = [s.id]
      if (s.kind === 'note' || s.kind === 'text') startEdit(s)
      if (s.kind !== 'pen') tool.value = 'pointer'
    } else if (tool.value === 'box') tool.value = 'pointer'
    clear()
  }
  return { down, move, up, ghost, box, erasing, cursor, leave, cancel: clear }
}
