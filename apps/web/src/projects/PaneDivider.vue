<script setup lang="ts">
import { tr } from '../i18n'

import { ref, computed } from 'vue'

const props = defineProps<{ min: number; max: number; size: number }>()
const emit = defineEmits<{ resize: [pixels?: number] }>()
const drag = ref<{ pointer: number; x: number; initial: number }>()
const active = computed(() => drag.value !== undefined)
function start(event: PointerEvent) {
  if (event.button || active.value) return
  const handle = event.currentTarget as HTMLElement
  handle.setPointerCapture(event.pointerId)
  drag.value = { pointer: event.pointerId, x: event.clientX, initial: props.size }
}
function move(event: PointerEvent) {
  const start = drag.value
  if (start && event.pointerId === start.pointer) emit('resize', start.initial + start.x - event.clientX)
}
</script>
<template>
  <div
    class="pane-divider"
    :class="{ resizing: active }"
    role="separator"
    tabindex="0"
    :aria-label="tr('调整面板宽度')"
    :title="tr('拖动调整宽度，双击还原')"
    aria-orientation="vertical"
    :aria-valuemin="min"
    :aria-valuemax="max"
    :aria-valuenow="size"
    @pointerdown="start"
    @pointermove="move"
    @lostpointercapture="drag = undefined"
    @dblclick="emit('resize')"
    @keydown.left.prevent="emit('resize', size + 24)"
    @keydown.right.prevent="emit('resize', size - 24)"
    @keydown.home.prevent="emit('resize', min)"
    @keydown.end.prevent="emit('resize', max)"
    @keydown.enter.prevent="emit('resize')"
  />
</template>
<style scoped>
.pane-divider {
  flex: none;
  position: relative;
  z-index: 3;
  width: var(--s4);
  cursor: col-resize;
  touch-action: none;
  user-select: none;
  outline: none;
}
.pane-divider::before {
  content: '';
  position: absolute;
  inset: calc(50% - 22px) 6px;
  border-radius: var(--pill);
  background: color-mix(in srgb, var(--sub) 32%, transparent);
  transition: background-color var(--fast);
}
.pane-divider:is(:hover, :focus-visible, .resizing)::before {
  background: var(--accent);
}
</style>
