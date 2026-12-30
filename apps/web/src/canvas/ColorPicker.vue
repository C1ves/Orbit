<script setup lang="ts">
import { tr } from '../i18n'

import { ref, watch } from 'vue'
import { ArrowLeft, Check } from '@lucide/vue'
import { palette } from './model'
const props = defineProps<{ value: string; compact: boolean }>()
const emit = defineEmits<{ choose: [string] }>()
const trigger = ref<HTMLButtonElement>()
const open = ref(false)
watch(
  () => props.compact,
  () => (open.value = false),
)
function close(event: MouseEvent | KeyboardEvent) {
  open.value = false
  if (!event.detail) trigger.value?.focus({ preventScroll: true })
}
function choose(color: string, event: MouseEvent) {
  emit('choose', color)
  close(event)
}
</script>
<template>
  <button
    v-if="compact"
    ref="trigger"
    class="icon swatch"
    :aria-label="open ? tr('返回选区操作') : tr('填充颜色')"
    :title="open ? tr('返回选区操作') : tr('填充颜色')"
    :aria-expanded="open"
    @click="open = !open"
    @keydown.esc.stop="close"
  >
    <ArrowLeft v-if="open" /><span v-else :style="{ background: value }"></span>
  </button>
  <div
    v-if="!compact || open"
    class="color-options"
    :class="{ expanded: compact }"
    role="group"
    :aria-label="tr('可用颜色')"
    @keydown.esc.stop="close"
  >
    <button
      v-for="(c, i) in palette"
      :key="c"
      class="swatch"
      :aria-pressed="c === value"
      :aria-label="tr('颜色 ') + (i + 1)"
      :title="[tr('柠檬黄'), tr('薄荷绿'), tr('天空蓝'), tr('薰衣草紫'), tr('珊瑚粉')][i]"
      @click="choose(c, $event)"
    >
      <span :style="{ background: c }"><Check v-if="value === c" /></span>
    </button>
  </div>
</template>
<style scoped>
.color-options {
  display: flex;
  align-items: center;
}
.swatch,
.color-options .swatch[aria-pressed='true'] {
  background: transparent;
  width: 32px;
  min-height: 36px;
  padding: 0;
  justify-content: center;
}
.color-options.expanded .swatch {
  width: var(--touch);
  min-height: var(--touch);
}
.swatch span {
  display: grid;
  place-items: center;
  width: 20px;
  height: 20px;
  border-radius: 50%;
  box-shadow: inset 0 0 0 1px #16182112;
  transition:
    scale var(--normal) var(--spring),
    box-shadow var(--fast);
}
.swatch[aria-pressed='true'] span {
  box-shadow:
    inset 0 0 0 1px #16182112,
    0 0 0 2px var(--material),
    0 0 0 3px var(--focus-ink);
}
@media (hover: hover) and (prefers-reduced-motion: no-preference) {
  :root:not([data-motion='reduce']) .swatch:hover span {
    scale: 1.12;
  }
  :root:not([data-motion='reduce']) .swatch:active span {
    scale: 0.92;
  }
}
.color-options.expanded .swatch span {
  width: 24px;
  height: 24px;
}
.swatch span svg {
  color: #30333e;
  width: 14px;
  height: 14px;
  stroke-width: 2.5;
  animation: color-chosen var(--normal) var(--spring);
}
@keyframes color-chosen {
  from {
    opacity: 0.1;
    scale: 0.45;
  }
}
</style>
