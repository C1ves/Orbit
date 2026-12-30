<script setup lang="ts" generic="T extends { id: number }">
import { tr } from '../../i18n'

import { computed, ref, watch } from 'vue'
import { ChevronLeft, ChevronRight } from '@lucide/vue'

const props = withDefaults(
  defineProps<{
    label: string
    items: T[]
    filter?: string
    size?: number
    compact?: boolean
  }>(),
  { size: 6 },
)
const page = ref(1)
const pages = computed(() => Math.max(1, Math.ceil(props.items.length / props.size)))
const visible = computed(() => props.items.slice((page.value - 1) * props.size, page.value * props.size))
watch(pages, (total) => (page.value = Math.min(total, page.value)))
watch(
  () => props.filter,
  () => (page.value = 1),
)
</script>
<template>
  <section class="member-group" :aria-label="label" :style="{ '--slots': Math.min(items.length, 3) }">
    <header v-if="!compact">
      <slot name="heading">
        <h3>
          {{ label }} <small>{{ items.length }}</small>
        </h3>
      </slot>
      <div class="group-pages" v-if="pages > 1">
        <button
          type="button"
          class="icon"
          :aria-label="label + tr('上一页')"
          :aria-disabled="page === 1"
          @click="page > 1 && page--"
        >
          <ChevronLeft />
        </button>
        <span aria-live="polite">{{ page }} / {{ pages }}</span>
        <button
          type="button"
          class="icon"
          :aria-label="label + tr('下一页')"
          :aria-disabled="page === pages"
          @click="page < pages && page++"
        >
          <ChevronRight />
        </button>
      </div>
    </header>
    <slot :rows="visible" />
  </section>
</template>
<style scoped>
.member-group {
  min-width: 0;
}
header,
h3,
.group-pages {
  display: flex;
  align-items: center;
}
header {
  min-height: var(--target);
  justify-content: space-between;
  gap: var(--s1) var(--s2);
  flex-wrap: wrap;
  margin-bottom: var(--s2);
}
h3 {
  gap: var(--s2);
  font-size: var(--reading);
  font-weight: var(--strong);
  margin: 0;
}
small,
.group-pages {
  font-variant-numeric: tabular-nums;
  font-size: var(--caption);
  color: var(--sub);
}
.group-pages span {
  text-align: center;
  min-width: 3.25em;
}
.group-pages svg {
  width: 16px;
  height: 16px;
}
.group-pages .icon[aria-disabled='true'] {
  opacity: 0.42;
  cursor: default;
  background: transparent;
}
</style>
