<script setup lang="ts">
import { tr } from '../i18n'

import { computed, nextTick, ref, watch } from 'vue'
import { ListTree } from '@lucide/vue'
import { useActionPopup } from '../shared/actionPopup'
import type { Section } from './liveMarkdown'

const { load } = defineProps<{ load: () => Section[] }>()
const emit = defineEmits<{ jump: [at: number] }>()
const open = ref(false)
const { trigger, panel, id, key } = useActionPopup(open, 'bottom', {
  align: 'end',
  minWidth: 282,
  maxHeight: 416,
})
const sections = computed(() => (open.value ? load() : []))
function jump(at: number) {
  open.value = false
  emit('jump', at)
}
watch(open, async (value) => {
  if (!value) return
  await nextTick()
  const nav = panel.value
  if (nav && !nav.contains(document.activeElement))
    nav.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' })
})
// Source offsets change on every edit before the current heading. Keep focus
// on a stable row, following its label when a peer inserts another heading.
watch(sections, async (next, previous) => {
  const nav = panel.value
  if (!nav?.contains(document.activeElement)) return
  const row = [...nav.querySelectorAll('button')].findIndex((el) => el === document.activeElement)
  if (row < 0) return
  const matches = (item: Section) =>
    item.label === previous[row].label && item.level === previous[row].level
  if (next[row] && matches(next[row])) return
  const occurrence = previous.slice(0, row).filter(matches).length
  const moved = next.filter(matches)[occurrence]
  await nextTick()
  if (!nav.isConnected) return
  const target = moved ? next.indexOf(moved) : Math.min(row, next.length - 1)
  const button = nav.querySelectorAll('button')[target] ?? trigger.value
  button?.focus({ preventScroll: true })
  button?.scrollIntoView({ block: 'nearest' })
})
</script>
<template>
  <div class="doc-outline" @keydown="key">
    <button
      ref="trigger"
      class="icon"
      :title="tr('文档大纲')"
      :aria-label="tr('文档大纲')"
      :aria-expanded="open"
      :aria-controls="open ? id : undefined"
      @click="open = !open"
    >
      <ListTree />
    </button>
    <nav
      v-if="open"
      ref="panel"
      :id="id"
      :aria-label="tr('文档大纲')"
      data-orbit-popup
      popover="manual"
      class="document-menu outline-popover"
    >
      <header>
        {{ tr('文档大纲') }}<span v-if="sections.length">{{ sections.length }}</span>
      </header>
      <p v-if="!sections.length">{{ tr('输入 # 和空格创建标题，就能在这里跳转。') }}</p>
      <button
        v-for="(section, i) in sections"
        :key="i"
        :aria-current="section.current ? 'location' : undefined"
        :aria-description="section.level + tr(' 级标题')"
        :style="{ '--depth': section.level - 1 }"
        @click="jump(section.at)"
      >
        <span class="heading-level" aria-hidden="true">H{{ section.level }}</span>
        <span class="heading-text">{{ section.label }}</span>
      </button>
    </nav>
  </div>
</template>
<style scoped>
.outline-popover {
  width: 308px;
  scroll-padding-block: calc(1.6 * var(--caption) + var(--s4)) var(--s1);
}
.outline-popover header {
  display: flex;
  gap: var(--s2);
  align-items: baseline;
  padding: var(--s1) var(--s3) var(--s2);
  position: sticky;
  top: calc(-1 * var(--menu-inset));
  background: var(--material);
  z-index: 1;
  color: var(--muted-ink);
  font-size: var(--caption);
  font-weight: var(--medium);
}
.outline-popover header span,
.heading-level {
  color: var(--sub);
  font-size: var(--tiny);
  font-variant-numeric: tabular-nums;
}
.outline-popover p {
  padding: var(--s2) var(--s3) var(--s3);
  font-size: var(--body);
  line-height: 1.7;
}
.outline-popover button {
  padding-left: calc(var(--s3) + var(--depth) * var(--s3));
  min-height: 36px;
  gap: var(--s2);
  text-align: left;
  white-space: normal;
  color: var(--muted-ink);
}
.outline-popover button[aria-current] {
  background: var(--soft);
  color: var(--accent);
  font-weight: var(--strong);
}
.heading-level {
  flex: none;
  width: 1.6em;
}
[aria-current] .heading-level {
  color: inherit;
}
.heading-text {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  overflow-wrap: anywhere;
}
@media (pointer: coarse) {
  .outline-popover button {
    min-height: var(--touch);
  }
}
</style>
