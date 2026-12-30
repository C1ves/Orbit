<script setup lang="ts">
import { tr } from '../i18n'

import { shallowRef } from 'vue'
import type { Shape } from './model'
const props = defineProps<{ shape: Shape; scale: number }>()
const emit = defineEmits<{ preview: [Shape | undefined]; commit: [Shape] }>()
const handles = [
  ['左上', -1, -1],
  ['右上', 1, -1],
  ['左下', -1, 1],
  ['右下', 1, 1],
] as const
const drag = shallowRef<{ shape: Shape; x: number; y: number; pointer: number }>()
function resize(s: Shape, dx: number, dy: number, x: number, y: number) {
  let w = Math.max(90, s.w + dx * x)
  let h = Math.max(78, s.h + dy * y)
  if (s.kind === 'image') {
    const delta = Math.abs(dx) >= Math.abs(dy) ? (dx * x) / s.w : (dy * y) / s.h
    const factor = Math.max(64 / Math.max(s.w, s.h), 1 + delta)
    w = s.w * factor
    h = s.h * factor
  }
  return {
    ...s,
    w,
    h,
    at: {
      x: s.at.x + (x < 0 ? s.w - w : 0),
      y: s.at.y + (y < 0 ? s.h - h : 0),
    },
  }
}
function begin(e: PointerEvent) {
  if (drag.value) return
  const target = e.currentTarget as HTMLElement
  target.setPointerCapture(e.pointerId)
  drag.value = { shape: props.shape, x: e.clientX, y: e.clientY, pointer: e.pointerId }
}
function move(e: PointerEvent, x: number, y: number) {
  const initial = drag.value
  if (!initial || initial.pointer !== e.pointerId) return
  const dx = (e.clientX - initial.x) / props.scale
  const dy = (e.clientY - initial.y) / props.scale
  emit('preview', resize(initial.shape, dx, dy, x, y))
}
function finish(e: PointerEvent) {
  const initial = drag.value
  if (!initial || initial.pointer !== e.pointerId) return
  if (e.type === 'pointerup' && props.shape !== initial.shape) emit('commit', props.shape)
  emit('preview', undefined)
  drag.value = undefined
}
function key(e: KeyboardEvent, x: number, y: number) {
  if (!e.key.startsWith('Arrow')) return
  e.preventDefault()
  const distance = e.shiftKey ? 10 : 1
  const dx = e.key === 'ArrowLeft' ? -distance : e.key === 'ArrowRight' ? distance : 0
  const dy = e.key === 'ArrowUp' ? -distance : e.key === 'ArrowDown' ? distance : 0
  emit('commit', resize(props.shape, dx, dy, x, y))
}
</script>
<template>
  <button
    v-for="[label, x, y] in handles"
    :key="label"
    class="resize-handle"
    :aria-label="tr('调整') + tr(label) + tr('角尺寸')"
    :style="{
      left: shape.at.x + (x > 0 ? shape.w : 0) + 'px',
      top: shape.at.y + (y > 0 ? shape.h : 0) + 'px',
      cursor: x === y ? 'nwse-resize' : 'nesw-resize',
      transform: 'translate(-50%,-50%) scale(' + 1 / scale + ')',
    }"
    @pointerdown="begin"
    @pointermove="move($event, x, y)"
    @pointerup="finish"
    @pointercancel="finish"
    @lostpointercapture="finish"
    @keydown="key($event, x, y)"
  ></button>
</template>
<style scoped>
.resize-handle,
.resize-handle:enabled:hover {
  background: transparent;
  width: 24px;
  min-height: 24px;
  padding: 0;
  border: none;
  touch-action: none;
  transition: none;
}
.resize-handle::before {
  content: '';
  width: 6px;
  height: 6px;
  background: var(--surface);
  border: 1.5px solid var(--accent);
  border-radius: 2px;
  transition:
    scale var(--normal) var(--spring),
    background-color var(--fast);
}
@media (hover: hover) {
  .resize-handle:hover::before {
    background: var(--soft);
  }
}
@media (hover: hover) and (prefers-reduced-motion: no-preference) {
  :root:not([data-motion='reduce']) .resize-handle:hover::before {
    scale: 1.3;
  }
}
@media (pointer: coarse) {
  .resize-handle {
    width: 32px;
    min-height: 32px;
  }
}
</style>
