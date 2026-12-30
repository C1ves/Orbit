import { computed, ref, shallowRef, watch, type ComputedRef } from 'vue'
import type { Shape } from './model'
import type { useViewport } from './useViewport'

// The menu can change width when a task is linked, or more shapes are selected.
// Measure the actual tools rather than assuming a constant number of buttons.
export function useSelectionTools(
  viewport: ReturnType<typeof useViewport>,
  selection: ComputedRef<Shape[]>,
  visible: ComputedRef<Shape[]>,
) {
  const context = ref<HTMLElement>()
  const bounds = shallowRef<{
    width: number
    height: number
    left: number
    bottom: number
    zoomX: number
    zoomY: number
  }>()
  watch(
    context,
    (el, _, cleanup) => {
      const host = el?.parentElement
      if (!el || !host) return
      const palette = host.querySelector<HTMLElement>('.palette')!
      const zoom = host.querySelector<HTMLElement>('.zoom')!
      function measure() {
        const parent = host!.getBoundingClientRect()
        const tools = palette.getBoundingClientRect()
        const controls = zoom.getBoundingClientRect()
        const horizontal = tools.width > tools.height
        bounds.value = {
          width: el!.offsetWidth,
          height: el!.offsetHeight,
          left: horizontal ? 8 : tools.right - parent.left + 12,
          bottom: horizontal ? tools.top - parent.top - 8 : parent.height - 8,
          zoomX: controls.width ? controls.left - parent.left - 8 : parent.width,
          zoomY: controls.height ? controls.top - parent.top - 8 : parent.height,
        }
      }
      const observer = new ResizeObserver(measure)
      for (const node of [host, el, palette, zoom]) observer.observe(node)
      measure()
      cleanup(() => observer.disconnect())
    },
    { flush: 'post' },
  )
  const placement = computed(() => {
    const { size, scale, offset } = viewport
    const box = bounds.value
    const items = selection.value
    if (!box || !items.length) return { visibility: 'hidden' as const }
    const { width, height, left, bottom, zoomX, zoomY } = box
    const x1 = Math.min(...items.map((s) => s.at.x)) * scale.value + offset.value.x
    const x2 = Math.max(...items.map((s) => s.at.x + s.w)) * scale.value + offset.value.x
    const y1 = Math.min(...items.map((s) => s.at.y)) * scale.value + offset.value.y
    const y2 = Math.max(...items.map((s) => s.at.y + s.h)) * scale.value + offset.value.y
    const horizontal = (x1 + x2 - width) / 2
    const vertical = (y1 + y2 - height) / 2
    const gap = 20
    const candidates = [
      [horizontal, y1 - gap - height],
      [horizontal, y2 + gap],
      [x2 + gap, vertical],
      [x1 - width - gap, vertical],
      [horizontal, 8],
      [horizontal, zoomY - height],
    ]
    let best = Infinity,
      x = 0,
      y = 0
    for (const [index, [preferredX, preferredY]] of candidates.entries()) {
      const l = Math.max(left, Math.min(preferredX, size.width - width - 8))
      const maxY = l + width > zoomX ? Math.min(zoomY, bottom) : bottom
      const t = Math.max(8, Math.min(preferredY, maxY - height))
      const overlap =
        Math.max(0, Math.min(l + width, x2 + 8) - Math.max(l, x1 - 8)) *
        Math.max(0, Math.min(t + height, y2 + 8) - Math.max(t, y1 - 8))
      const coversContent = visible.value.some((s) => {
        if ((!s.text && s.kind !== 'pen' && s.kind !== 'image') || items.includes(s)) return false
        const sx = s.at.x * scale.value + offset.value.x
        const sy = s.at.y * scale.value + offset.value.y
        return (
          sx < l + width && sy < t + height && sx + s.w * scale.value > l && sy + s.h * scale.value > t
        )
      })
      const score =
        overlap * 100 +
        (coversContent ? 2000 : 0) +
        (index >= 4 ? 800 : 0) +
        Math.abs(l - preferredX) +
        Math.abs(t - preferredY)
      if (score < best) {
        x = l
        y = t
        best = score
      }
    }
    return { left: Math.round(x) + 'px', top: Math.round(y) + 'px' }
  })
  return { context, placement }
}
