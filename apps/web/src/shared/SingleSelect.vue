<script setup lang="ts" generic="T extends string | number | null">
import { tr } from '../i18n'

import { computed, nextTick, ref, useId, watch } from 'vue'
import { Check, ChevronDown, Search } from '@lucide/vue'
import { useFloatingPanel } from './floating'
defineOptions({ inheritAttrs: false })
const props = defineProps<{
  modelValue: T
  options: readonly { label: string; value: T; disabled?: boolean; title?: string }[]
  label: string
  disabled?: boolean
  placement?: 'top' | 'bottom' | 'auto'
  align?: 'start' | 'end'
  minWidth?: number
  variant?: 'field' | 'plain' | 'compact'
  searchable?: boolean
  placeholder?: string
  title?: string
  restoreFocus?: HTMLTextAreaElement
}>()
const emit = defineEmits<{ 'update:modelValue': [value: T] }>()
const trigger = ref<HTMLButtonElement>(),
  panel = ref<HTMLElement>(),
  search = ref<HTMLInputElement>()
const id = useId(),
  open = ref(false),
  active = ref(-1),
  query = ref('')
const selected = computed(() => props.options.find((o) => o.value === props.modelValue))
const hasSearch = computed(() => props.searchable && props.options.length > 6)
const rows = computed(() => {
  const filter = query.value.trim().toLocaleLowerCase()
  return filter
    ? props.options.filter((o) => o.label.toLocaleLowerCase().includes(filter))
    : props.options
})
const current = () => rows.value.findIndex((o) => o.value === props.modelValue && !o.disabled)
const layout = useFloatingPanel(trigger, panel, props, () => close(false))
let caret: [number, number, 'forward' | 'backward' | 'none'] | undefined
function remember() {
  const field = props.restoreFocus
  caret =
    field && document.activeElement === field
      ? [field.selectionStart, field.selectionEnd, field.selectionDirection]
      : undefined
}
function reveal() {
  const list = panel.value?.querySelector<HTMLElement>('[role=listbox]')
  const row = list?.children[active.value] as HTMLElement | undefined
  if (!list || !row) return
  const offset = row.offsetTop - list.scrollTop
  if (offset < 0) list.scrollTop += offset
  else if (offset + row.offsetHeight > list.clientHeight)
    list.scrollTop += offset + row.offsetHeight - list.clientHeight
}
function close(restore = true) {
  if (!open.value) return
  open.value = false
  if (restore) {
    const field = props.restoreFocus
    if (field?.isConnected && caret) {
      field.setSelectionRange(...caret)
      field.focus({ preventScroll: true })
    } else trigger.value?.focus({ preventScroll: true })
  }
  caret = undefined
}
async function show() {
  if (props.disabled) return
  query.value = ''
  open.value = true
  active.value = current()
  await nextTick()
  if (!open.value) return
  ;(search.value ?? trigger.value)?.focus({ preventScroll: true })
  reveal()
}
function choose(index: number) {
  const option = rows.value[index]
  if (!option || option.disabled) return
  if (option.value !== props.modelValue) emit('update:modelValue', option.value)
  close()
}
function move(step: number, from = active.value) {
  const length = rows.value.length
  for (let i = 0; i < length; i++) {
    from = (from + step + length) % length
    if (!rows.value[from].disabled) {
      active.value = from
      reveal()
      return
    }
  }
}
function key(event: KeyboardEvent) {
  if (event.isComposing || event.keyCode === 229) return
  const key = event.key
  if (key === 'Tab' && open.value) {
    close(false)
    return
  }
  const fromInput = event.target === search.value
  if (!open.value && !['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(key)) return
  if (fromInput && ['Home', 'End', ' '].includes(key)) return
  if (!['Enter', ' ', 'Escape', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(key)) return
  event.preventDefault()
  event.stopPropagation()
  if (!open.value) return void show()
  if (key === 'Escape') return close()
  if (key === 'Home') return move(1, -1)
  if (key === 'End') return move(-1, 0)
  if (key === 'ArrowDown' || key === 'ArrowUp') return move(key === 'ArrowDown' ? 1 : -1)
  choose(active.value)
}
watch(rows, async () => {
  if (!open.value) return
  active.value = current()
  await nextTick()
  layout()
  if (active.value < 0) move(1)
  else reveal()
})
watch(
  () => props.disabled,
  (disabled) => {
    if (disabled && open.value) close(false)
  },
)
</script>
<template>
  <button
    v-bind="$attrs"
    type="button"
    class="single-select"
    :class="'as-' + (variant ?? 'field')"
    role="combobox"
    ref="trigger"
    :aria-label="label"
    :title="title"
    aria-haspopup="listbox"
    :aria-expanded="open"
    :aria-controls="open ? id : undefined"
    :aria-activedescendant="open && active >= 0 ? id + '-' + active : undefined"
    :disabled="disabled"
    @pointerdown="!open && remember()"
    @click="open ? close() : show()"
    @keydown="key"
  >
    <slot name="prefix" />
    <span class="ellipsis select-value"
      ><slot name="value" :option="selected">{{ selected?.label ?? placeholder ?? label }}</slot></span
    >
    <ChevronDown class="select-chevron" aria-hidden="true" />
  </button>
  <div
    v-if="open"
    ref="panel"
    class="choice-panel"
    popover="manual"
    data-orbit-popup
    @keydown="key"
    @click.stop
  >
    <div class="choice-search" v-if="hasSearch">
      <Search />
      <input
        ref="search"
        v-model="query"
        :aria-label="tr('搜索{0}', label)"
        :placeholder="tr('搜索')"
        autocomplete="off"
        role="combobox"
        aria-expanded="true"
        :aria-controls="id"
        :aria-activedescendant="active >= 0 ? id + '-' + active : undefined"
      />
    </div>
    <div class="choice-list" role="listbox" :aria-label="label" :id="id">
      <div
        v-for="(option, i) in rows"
        :key="String(option.value)"
        role="option"
        class="choice-row"
        :id="id + '-' + i"
        :aria-label="option.label"
        :title="option.title"
        :aria-selected="option.value === modelValue"
        :aria-disabled="option.disabled || undefined"
        :class="{ pointed: active === i && !option.disabled }"
        @pointermove="!option.disabled && (active = i)"
        @mousedown.prevent
        @click.prevent="choose(i)"
      >
        <span>{{ option.label }}</span><Check v-if="option.value === modelValue" aria-hidden="true" />
      </div>
    </div>
    <div class="choice-none" v-if="!rows.length" role="status">{{ tr('无匹配项') }}</div>
  </div>
</template>
<style scoped>
.single-select {
  max-width: 100%;
  min-width: 0;
  gap: 6px;
  text-align: left;
  font-weight: var(--regular);
  color: var(--ink);
}
.as-field {
  width: 100%;
  min-height: 44px;
  padding: 8px 12px;
  border: 1px solid var(--control);
  border-radius: var(--r2);
  background: var(--surface);
  font-size: var(--reading);
  justify-content: flex-start;
}
.as-field .select-chevron {
  margin-inline-start: auto;
}
.single-select[aria-expanded='true'] {
  background: var(--hover);
  outline: none;
}
.single-select.as-field[aria-expanded='true'] {
  background: var(--surface);
  border-color: var(--focus-ink);
}
.as-compact {
  padding: 4px 8px;
  min-height: 32px;
  border-radius: var(--r2);
}
.single-select .select-chevron {
  width: 14px;
  height: 14px;
  color: var(--sub);
  transition: rotate var(--normal) var(--ease);
}
.single-select[aria-expanded='true'] .select-chevron {
  rotate: 180deg;
}
.choice-panel {
  position: fixed;
  inset: auto;
  z-index: 60;
  width: max-content;
  height: auto;
  padding: var(--menu-inset);
  margin: 0;
  background: var(--material);
  color: var(--ink);
  border: 1px solid var(--line);
  border-radius: var(--r3);
  box-shadow: var(--shadow-popover);
  overflow: hidden;
  font: 400 var(--body)/1.5 var(--font);
  text-align: left;
  white-space: normal;
  cursor: default;
}
.choice-panel:popover-open {
  display: flex;
  flex-direction: column;
  animation: menu-in var(--normal) var(--ease);
}
.choice-list {
  overflow-y: auto;
  overscroll-behavior: contain;
  position: relative;
  scrollbar-width: thin;
  min-height: 0;
}
.choice-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 18px;
  align-items: center;
  gap: 16px;
  padding: 8px 12px;
  min-height: var(--menu-item);
  border-radius: var(--r2);
  user-select: none;
  cursor: pointer;
  overflow-wrap: anywhere;
  transition: background-color var(--fast);
}
.choice-row + .choice-row {
  margin-top: 2px;
}
.choice-row.pointed {
  background: var(--hover);
}
.choice-row[aria-selected='true'] {
  color: var(--accent);
  font-weight: var(--medium);
}
.choice-row[aria-disabled='true'] {
  opacity: 0.48;
  cursor: default;
}
.choice-row svg {
  stroke-width: 2.1;
}
.choice-none,
.choice-search {
  padding: 8px 12px;
  color: var(--sub);
}
.choice-search {
  display: flex;
  gap: 8px;
  align-items: center;
  margin-bottom: 4px;
  background: var(--hover);
  border-radius: var(--r2);
}
.choice-search input {
  border: none;
  padding: 0;
  background: transparent;
  font-size: inherit;
}
@media (max-width: 759px), (pointer: coarse) {
  .single-select {
    min-height: var(--touch);
  }
  .choice-panel {
    font-size: var(--reading);
  }
  .choice-search input {
    font-size: 1rem;
  }
}
@media (forced-colors: active) {
  .choice-row.pointed {
    outline: 2px solid Highlight;
    outline-offset: -2px;
  }
}
</style>
