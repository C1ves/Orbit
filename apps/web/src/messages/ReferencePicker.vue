<script setup lang="ts">
import { tr } from '../i18n'

import { computed, nextTick, ref, useId, watch } from 'vue'
import { Link2, Search, Check } from '@lucide/vue'
import type { SpaceRef, SpaceRefKey } from '@orbit/contracts'
import { board } from '../projects/data'
import { useLibrary } from '../files/library'
import { useFloatingPanel } from '../shared/floating'
import ReferenceLabel from './ReferenceLabel.vue'

const props = defineProps<{ selected: SpaceRefKey[]; disabled: boolean }>()
const emit = defineEmits<{ choose: [item: SpaceRefKey] }>()
const { active, entry, ready, error } = useLibrary()
const trigger = ref<HTMLButtonElement>()
const panel = ref<HTMLElement>()
const search = ref<HTMLInputElement>()
const list = ref<HTMLElement>()
const id = useId()
const tabs = [
  ['doc', '文档'],
  ['task', '任务'],
  ['file', '共享文件'],
] as const
const tab = ref<SpaceRefKey['kind']>('doc')
const open = ref(false)
const query = ref('')
const index = ref(0)
const limit = ref(40)
type Choice = SpaceRef & { note?: string }

const rows = computed<Choice[]>(() => {
  const items = board.value
  if (!items || !open.value) return []
  if (tab.value === 'task')
    return items.tasks.map((t) => ({
      id: t.id,
      name: t.title,
      kind: 'task',
      num: t.num,
      note: t.archived ? tr('已归档') : undefined,
    }))
  if (tab.value === 'doc')
    return items.resources
      .filter((r) => r.kind === 'doc')
      .map((r) => ({ id: r.id, name: r.name, kind: 'doc' }))
  return active.value
    .filter((f) => f.kind !== 'folder')
    .map((f) => ({
      id: f.id,
      name: f.name,
      kind: 'file',
      note: entry(f.parent)?.name,
    }))
})
const choices = computed(() => {
  const text = query.value.trim().toLowerCase()
  return text
    ? rows.value.filter(
        (r) =>
          (r.name ?? '').toLowerCase().includes(text) ||
          r.note?.toLowerCase().includes(text) ||
          (r.num && ('#' + r.num).includes(text)),
      )
    : rows.value
})
const page = computed(() => choices.value.slice(0, limit.value))
const selected = (row: SpaceRefKey) => props.selected.some((r) => row.kind === r.kind && r.id === row.id)
function reset() {
  index.value = 0
  limit.value = 40
  if (list.value) list.value.scrollTop = 0
}
function close(focus = false) {
  open.value = false
  if (focus) trigger.value?.focus({ preventScroll: true })
}
useFloatingPanel(trigger, panel, { placement: 'top', minWidth: 300, maxHeight: 396 }, () => close())
watch(
  () => props.disabled,
  (v) => {
    if (v) close()
  },
)
watch(query, reset)
watch(page, (rows) => {
  if (index.value >= rows.length) index.value = 0
})
function pick(row: SpaceRefKey) {
  if (props.disabled || selected(row)) return
  close()
  emit('choose', { kind: row.kind, id: row.id })
}
async function show(kind: SpaceRefKey['kind']) {
  if (props.disabled) return
  tab.value = kind
  open.value = true
  query.value = ''
  reset()
  await nextTick()
  search.value?.focus({ preventScroll: true })
}
function scroll() {
  const el = list.value
  if (el && el.scrollHeight - el.scrollTop - el.clientHeight < 76 && limit.value < choices.value.length)
    limit.value += 40
}
async function key(event: KeyboardEvent) {
  if (event.isComposing || event.keyCode === 229) return
  if (event.key === 'Escape' && open.value) {
    event.stopPropagation()
    event.preventDefault()
    close(true)
  }
  if (event.target !== search.value) return
  if (event.key === 'Enter') {
    event.preventDefault()
    const row = page.value[index.value]
    if (row) pick(row)
    return
  }
  if (!['ArrowDown', 'ArrowUp'].includes(event.key) || !page.value.length) return
  event.preventDefault()
  const next = index.value + (event.key === 'ArrowDown' ? 1 : -1)
  if (next >= limit.value && choices.value.length > limit.value) limit.value += 40
  index.value = (next + page.value.length) % page.value.length
  await nextTick()
  list.value?.children[index.value]?.scrollIntoView({ block: 'nearest' })
}
</script>

<template>
  <div class="reference-picker" @keydown="key">
    <button
      type="button"
      ref="trigger"
      class="icon"
      :aria-label="tr('引用项目内容')"
      :title="tr('引用文档、任务或共享文件')"
      :disabled="disabled"
      aria-haspopup="dialog"
      :aria-expanded="open"
      :aria-controls="open ? id : undefined"
      @click="open ? close() : show(tab)"
    >
      <Link2 />
    </button>
    <div
      v-if="open"
      ref="panel"
      :id="id"
      class="popover reference-menu"
      popover="manual"
      role="dialog"
      :aria-label="tr('引用项目内容')"
      data-orbit-popup
    >
      <div class="segments" role="group" :aria-label="tr('引用类型')">
        <button
          v-for="[kind, name] in tabs"
          :key="kind"
          type="button"
          :aria-pressed="kind === tab"
          @click="show(kind)"
        >
          {{ tr(name) }}
        </button>
      </div>
      <div class="reference-query">
        <Search /><input
          ref="search"
          type="text"
          v-model="query"
          role="combobox"
          :aria-label="tr('搜索项目内容')"
          :placeholder="
            tab === 'task'
              ? tr('搜索任务或 #编号')
              : tab === 'doc'
                ? tr('搜索文档')
                : tr('搜索文件或所在文件夹')
          "
          :aria-controls="id + '-list'"
          aria-autocomplete="list"
          aria-expanded="true"
          :aria-activedescendant="page.length ? id + '-' + index : undefined"
        />
      </div>
      <div
        ref="list"
        class="reference-results scrolling"
        :id="id + '-list'"
        role="listbox"
        :aria-label="tr('可引用内容')"
        @scroll="scroll"
      >
        <button
          v-for="(row, i) in page"
          :key="row.kind + row.id"
          :id="id + '-' + i"
          type="button"
          role="option"
          :aria-selected="i === index"
          :disabled="selected(row)"
          tabindex="-1"
          @pointermove="index = i"
          @mousedown.prevent
          @click="pick(row)"
        >
          <ReferenceLabel :item="row" />
          <small class="ellipsis" v-if="row.note">{{ row.note }}</small>
          <Check class="push" v-if="selected(row)" :aria-label="tr('已引用')" />
        </button>
      </div>
      <p v-if="!page.length" class="muted" role="status">
        {{
          tab === 'file' && !ready
            ? error || tr('正在读取文件…')
            : query
              ? tr('没有匹配的内容')
              : tr('暂无可引用的内容')
        }}
      </p>
    </div>
  </div>
</template>

<style scoped>
.reference-picker {
  display: flex;
}
.reference-menu {
  display: flex;
  flex-direction: column;
  width: 348px;
  overflow-y: auto;
  gap: var(--s2);
}
.reference-menu .segments {
  width: 100%;
}
.reference-menu .segments button {
  justify-content: center;
  font-size: var(--caption);
  padding-inline: var(--s1);
  flex: 1;
  min-height: 32px;
  margin: 0;
}
.reference-menu .segments button:last-child {
  flex: 1.35;
}
.reference-query {
  position: relative;
}
.reference-query > svg {
  position: absolute;
  top: 50%;
  left: var(--s3);
  color: var(--sub);
  translate: 0 -50%;
  width: 16px;
}
.reference-query input {
  padding: var(--s2) var(--s3) var(--s2) 36px;
  font-size: var(--body);
}
.reference-results {
  scrollbar-width: thin;
  flex: auto;
}
.reference-menu .reference-results button {
  display: flex;
  padding-inline: var(--s2);
  min-height: var(--menu-item);
  gap: var(--s2);
}
.reference-menu .reference-results small {
  max-width: 35%;
  margin-left: auto;
  font-size: var(--tiny);
  color: var(--sub);
}
.reference-results button[aria-selected='true']:enabled {
  background: var(--hover);
}
.reference-menu p {
  text-align: center;
  padding-block: var(--s5);
  font-size: var(--caption);
}
</style>
