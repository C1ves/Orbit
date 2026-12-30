<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref } from 'vue'
const tip = ref(''),
  left = ref(0),
  top = ref(0)
let timer: ReturnType<typeof setTimeout>, active: HTMLElement | undefined
function clear() {
  clearTimeout(timer)
  tip.value = ''
  if (active && active.dataset.tip) {
    if (!active.hasAttribute('title')) active.title = active.dataset.tip
    delete active.dataset.tip
  }
  active = undefined
}
function show(e: PointerEvent | FocusEvent) {
  if ('pointerType' in e && e.pointerType !== 'mouse') return
  const button = (e.target as HTMLElement)?.closest<HTMLElement>('button[title],label[title]')
  if (!button || button === active || !button.title || button.closest('dialog')) return
  clear()
  active = button
  button.dataset.tip = button.title
  button.removeAttribute('title')
  timer = setTimeout(() => {
    if (!button.isConnected || button.hasAttribute('title')) return clear()
    // A clipped document still has its full innerText. Only suppress an
    // icon hint when its explicitly marked navigation label is on screen.
    if (
      Array.from(button.querySelectorAll<HTMLElement>('[data-nav-label]')).some((el) => el.offsetWidth)
    )
      return
    const rect = button.getBoundingClientRect()
    left.value = Math.max(90, Math.min(innerWidth - 90, rect.x + rect.width / 2))
    top.value = rect.bottom < innerHeight - 40 ? rect.bottom + 6 : rect.top - 36
    tip.value = button.dataset.tip || ''
  }, 500)
}
function leave(e: PointerEvent) {
  if (active && !active.contains(e.relatedTarget as Node)) clear()
}
const hide = ['pointerdown', 'keydown', 'focusout', 'scroll']
onMounted(() => {
  document.addEventListener('pointerover', show)
  document.addEventListener('focusin', show)
  document.addEventListener('pointerout', leave)
  hide.forEach((n) => document.addEventListener(n, clear, true))
})
onBeforeUnmount(() => {
  clear()
  document.removeEventListener('pointerover', show)
  document.removeEventListener('focusin', show)
  document.removeEventListener('pointerout', leave)
  hide.forEach((n) => document.removeEventListener(n, clear, true))
})
</script>
<template>
  <div v-if="tip" class="tooltip" role="tooltip" :style="{ left: left + 'px', top: top + 'px' }">
    {{ tip }}
  </div>
</template>
<style>
.tooltip {
  position: fixed;
  transform: translateX(-50%);
  z-index: 50;
  pointer-events: none;
  animation: fade var(--fast);
  max-width: 178px;
  font-size: var(--tiny);
  border-radius: var(--r1);
  box-shadow: var(--shade);
  background: var(--material);
  backdrop-filter: var(--blur);
  border: 1px solid var(--line);
  padding: 4px 8px;
}
</style>
