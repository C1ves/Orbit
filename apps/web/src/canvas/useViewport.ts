import { onMounted, onBeforeUnmount, ref, reactive, type Ref } from 'vue'
import type { Point } from './model'
export function useViewport(host: Ref<HTMLElement | undefined>) {
  const size = reactive({ width: 1, height: 1 })
  const offset = ref({ x: 0, y: 0 }),
    scale = ref(1)
  const middle = () => ({ x: size.width / 2, y: size.height / 2 })
  const world = (p: Point) => ({
    x: (p.x - offset.value.x) / scale.value,
    y: (p.y - offset.value.y) / scale.value,
  })
  function center(p: Point) {
    offset.value = { x: size.width / 2 - p.x * scale.value, y: size.height / 2 - p.y * scale.value }
  }
  const observer = new ResizeObserver(([entry]) => {
    const p = world(middle()),
      initial = size.width === 1
    size.width = entry.contentRect.width
    size.height = entry.contentRect.height
    if (!initial) center(p)
  })
  onMounted(() => observer.observe(host.value!))
  onBeforeUnmount(() => observer.disconnect())
  function zoom(value: number, p = middle(), prior = world(p)) {
    scale.value = Math.max(0.2, Math.min(3, value))
    offset.value = { x: p.x - prior.x * scale.value, y: p.y - prior.y * scale.value }
  }
  function local(e: PointerEvent | WheelEvent) {
    const rect = host.value!.getBoundingClientRect()
    return { x: e.clientX - rect.left, y: e.clientY - rect.top }
  }
  function wheel(e: WheelEvent) {
    zoom(scale.value * Math.exp(-0.0018 * e.deltaY), local(e))
  }
  return { size, scale, offset, center, world, local, zoom, wheel }
}
