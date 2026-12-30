<script lang="ts">
import { tr } from '../i18n'
import type { Project } from '@orbit/contracts'

type NamedProject = Pick<Project, 'id' | 'publicId' | 'name'>

export function projectLabel(name: string, id: number, duplicate: boolean) {
  return duplicate ? name + ' · ' + tr('项目 #') + id : name
}

// Use the entire collection, so filtering a project does not hide a distinguishing number.
export function duplicateProjectNames(projects: readonly NamedProject[]) {
  const names = new Map<string, string>()
  const duplicates = new Set<string>()
  for (const { name } of projects) {
    const key = name.normalize('NFC').replace(/\s+/g, ' ')
    const previous = names.get(key)
    if (previous !== undefined) duplicates.add(previous).add(name)
    else names.set(key, name)
  }
  return duplicates
}
const segments =
  typeof Intl.Segmenter === 'function'
    ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    : undefined
</script>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue'
import { ChevronDown } from '@lucide/vue'
import ProjectMark from '../shared/ProjectMark.vue'

defineOptions({ inheritAttrs: false })
const props = defineProps<{
  project: NamedProject
  duplicate?: boolean
  action?: boolean
  cover?: boolean
  compact?: boolean
}>()
const nameId = useId()
const title = ref<HTMLElement>()
const measure = ref<HTMLElement>()
const expanded = ref(false)
const clipped = ref(false)
const keep = ref(4)
const suffix = computed(() => {
  const name = props.project.name
  const chars = segments ? Array.from(segments.segment(name), (s) => s.segment) : Array.from(name)
  return chars.slice(-keep.value).join('')
})
const toggle = computed(() => (expanded.value ? tr('收起项目名称') : tr('展开完整项目名称')))
async function toggleName() {
  expanded.value = !expanded.value
  await nextTick()
  measureName()
  title.value?.closest('.project-line')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
}
watch(
  () => props.project.name,
  () => (expanded.value = false),
)
function measureName() {
  // On narrow cards the expanded title occupies a different, full-width row.
  // Only its original space determines whether it needs a disclosure control.
  if (expanded.value || !title.value?.clientWidth || !measure.value) return
  const width = title.value.clientWidth
  clipped.value = measure.value.offsetWidth > width + 1
  const em = width / parseFloat(getComputedStyle(title.value).fontSize)
  keep.value = Math.max(1, Math.min(10, Math.ceil(em * 0.44)))
}
let resize: ResizeObserver
onMounted(() => {
  // Compare the actual typeset width, including CJK and fallback fonts, after zoom or resizing.
  resize = new ResizeObserver(measureName)
  resize.observe(title.value!)
  resize.observe(measure.value!)
})
onBeforeUnmount(() => resize.disconnect())
</script>

<template>
  <span
    class="project-line"
    :class="{ 'has-toggle': clipped && !compact, 'show-name': expanded, 'compact-name': compact }"
  >
    <component
      :is="action ? 'button' : 'span'"
      :type="action ? 'button' : undefined"
      class="project-link"
      v-bind="$attrs"
    >
      <ProjectMark v-if="!compact" :project="project" :cover="cover" />
      <span class="project-title">
        <span class="project-name" ref="title" :id="nameId">
          <span class="name-probe" aria-hidden="true"
            ><span ref="measure" :data-name="project.name"></span
          ></span>
          <template v-if="clipped && !expanded">
            <span class="name-head">{{ project.name.slice(0, -suffix.length) }}</span><bdi
              class="name-tail"
              >{{ suffix }}</bdi
            >
          </template>
          <template v-else>{{ project.name }}</template>
        </span>
        <span v-if="(duplicate && !compact) || $slots.default" class="project-meta">
          <slot />
          <span v-if="duplicate && !compact" class="project-number"
            >{{ tr('项目 #') }}{{ project.id }}</span
          >
        </span>
      </span>
      <span v-if="duplicate && compact" class="project-number compact-id"
        >{{ tr('项目 #') }}{{ project.id }}</span
      >
      <slot name="after" />
    </component>
    <button
      v-if="clipped && !compact"
      class="name-toggle"
      type="button"
      :title="toggle"
      :aria-label="toggle + tr('，项目 #') + project.id"
      :aria-controls="nameId"
      :aria-describedby="nameId"
      :aria-expanded="expanded"
      @click.stop="toggleName"
    >
      <ChevronDown />
    </button>
  </span>
</template>

<style scoped>
.project-line {
  position: relative;
  display: flex;
  align-items: center;
  min-width: 0;
}
.project-link {
  display: flex;
  flex: 1;
  align-items: center;
  min-width: 0;
  text-align: left;
  gap: var(--s3);
  white-space: normal;
}
.project-title {
  flex: 1;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  min-width: 0;
  gap: var(--s1);
}
.project-name {
  position: relative;
  display: flex;
  min-width: 0;
  overflow-wrap: anywhere;
  line-height: 1.45;
  font-weight: var(--medium);
}
.project-line:not(.show-name) .project-name {
  overflow: hidden;
  white-space: nowrap;
}
.compact-name .project-name {
  font-weight: var(--regular);
  line-height: 1.5;
}
.name-probe {
  position: absolute;
  inset: 0;
  overflow: hidden;
  visibility: hidden;
  pointer-events: none;
}
.name-probe span {
  display: block;
  width: max-content;
  white-space: nowrap;
}
.name-probe span::before {
  content: attr(data-name);
}
.name-head,
.name-tail {
  white-space: pre;
}
.name-head {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}
.name-tail {
  flex: none;
}
.project-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--s1) var(--s2);
  color: var(--sub);
  font-size: var(--tiny);
  font-weight: var(--regular);
}
.project-number {
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.compact-id {
  flex: none;
  color: var(--sub);
  font-size: var(--tiny);
  font-weight: var(--regular);
}
.compact-name .project-link {
  gap: var(--s2);
  align-items: baseline;
}
.project-line .name-toggle {
  display: inline-flex;
  justify-content: center;
  align-items: center;
  flex: none;
  margin: 0;
  padding: 0;
  width: var(--tool-size);
  min-height: var(--tool-size);
  color: var(--sub);
}
.name-toggle:is(:hover, :focus-visible) {
  color: var(--ink);
}
.name-toggle svg {
  width: 17px;
  height: 17px;
  transition: rotate var(--normal) var(--ease);
}
.name-toggle[aria-expanded='true'] svg {
  rotate: 180deg;
}
</style>
