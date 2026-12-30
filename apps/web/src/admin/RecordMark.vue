<script setup lang="ts">
import { computed } from 'vue'
import { AgentIcon } from '../shared/productIcons'
import ProjectMark from '../shared/ProjectMark.vue'
import { color } from '@orbit/contracts'

const props = defineProps<{
  item: { id: number; name: string; admin?: boolean; publicId?: string; preset?: string }
}>()
const kind = computed(() =>
  'admin' in props.item ? 'user' : 'preset' in props.item ? 'agent' : 'project',
)
const initials = computed(() => {
  const parts = props.item.name
    .trim()
    .split(/[\s·._-]+/u)
    .filter(Boolean)
  const first = (parts[0] && /^[a-z]/i.test(parts[0]) ? parts.slice(0, 2) : parts.slice(0, 1))
    .map((part) => Array.from(part)[0])
    .join('')
    .toUpperCase()
  return Array.from(first).slice(0, 2).join('') || '#'
})
</script>
<template>
  <ProjectMark
    v-if="kind === 'project'"
    class="record-mark-project"
    :project="{ publicId: item.publicId ?? String(item.id) }"
  />
  <span
    v-else
    class="record-mark"
    :class="{ 'two-letters': kind === 'user' && Array.from(initials).length > 1 }"
    :data-kind="kind"
    aria-hidden="true"
    :style="{ '--hue': kind === 'user' ? color(item.id) : 'var(--green)' }"
  >
    <template v-if="kind === 'user'">{{ initials }}</template>
    <AgentIcon v-else />
  </span>
</template>
<style scoped>
.record-mark-project {
  --project-mark-size: var(--mark-size, 32px);
}
.record-mark.two-letters {
  font-size: calc(var(--diameter) * 0.34);
}
.record-mark {
  --diameter: var(--mark-size, 32px);
  display: inline-grid;
  place-items: center;
  width: var(--diameter);
  height: var(--diameter);
  flex: none;
  font-size: calc(var(--diameter) * 0.405);
  font-weight: 610;
  line-height: 1;
  letter-spacing: -0.04em;
  background: color-mix(in srgb, var(--hue) 10%, var(--surface));
  color: color-mix(in srgb, var(--hue) 66%, var(--ink));
  border-radius: 28%;
}
.record-mark[data-kind='user'] {
  border-radius: 50%;
  background: linear-gradient(
    145deg,
    color-mix(in srgb, var(--hue) 9%, var(--surface)),
    color-mix(in srgb, var(--hue) 21%, var(--surface))
  );
  box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--hue) 9%, transparent);
}
:where([data-theme='dark']) .record-mark {
  color: color-mix(in srgb, var(--hue) 43%, var(--ink));
}
.record-mark svg {
  width: 52%;
  height: 52%;
}
</style>
