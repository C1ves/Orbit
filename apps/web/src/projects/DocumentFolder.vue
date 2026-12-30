<script setup lang="ts">
import { tr } from '../i18n'

import { computed, nextTick, ref, useId, watch } from 'vue'
import { ChevronRight, Plus, LoaderCircle } from '@lucide/vue'
import { DocumentIcon } from '../shared/productIcons'
import { archived } from './data'
import type { Resource } from '@orbit/contracts'
import { useFloatingPanel } from '../shared/floating'
const props = defineProps<{ docs: Resource[]; current?: number; compact?: boolean; pending?: number }>()
const expanded = defineModel<boolean>('expanded', { required: true })
const emit = defineEmits<{ select: [id: number]; create: [] }>()
const id = useId()
const floating = ref(false)
const trigger = ref<HTMLButtonElement>()
const body = ref<HTMLElement>()
const list = ref<HTMLElement>()
const opened = computed(() => (props.compact ? floating.value : expanded.value))
const active = computed(() => !!props.current && (props.compact || !opened.value))
useFloatingPanel(
  trigger,
  computed(() => (props.compact ? body.value : undefined)),
  { placement: 'bottom', minWidth: 264, maxHeight: 460 },
  () => {
    floating.value = false
  },
)
function toggle(next: boolean) {
  if (props.compact) floating.value = next
  else expanded.value = next
}
function select(id: number) {
  floating.value = false
  emit('select', id)
}
function create() {
  floating.value = false
  emit('create')
}
function describe(event: Event) {
  const button = event.currentTarget as HTMLButtonElement
  const label = button.querySelector<HTMLElement>('.ellipsis')
  if (!label || button.dataset.tip) return
  if (label.scrollWidth > label.clientWidth) button.title = label.innerText
  else button.removeAttribute('title')
}
function reveal() {
  const box = list.value
  const item = box?.querySelector<HTMLElement>('[aria-current="page"]')
  if (!box || !item || !opened.value) return
  const top = item.offsetTop
  if (top < box.scrollTop) box.scrollTop = top
  else if (top + item.offsetHeight > box.scrollTop + box.clientHeight)
    box.scrollTop = top + item.offsetHeight - box.clientHeight
}
watch([opened, () => props.current, list], () => nextTick(reveal), { flush: 'post' })
async function keys(event: KeyboardEvent) {
  if (event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey)
    return
  const key = event.key
  if (!['ArrowLeft', 'ArrowRight', 'ArrowDown', 'ArrowUp', 'Home', 'End', 'Escape'].includes(key)) return
  const close = key === 'Escape' || key === 'ArrowLeft'
  if (close && !opened.value) return
  event.preventDefault()
  event.stopPropagation()
  if (close) {
    if (key === 'Escape' || event.target === trigger.value || props.compact) toggle(false)
    trigger.value?.focus({ preventScroll: true })
    return
  }
  if (!opened.value) {
    toggle(true)
    await nextTick()
    if (key === 'ArrowRight' && !props.compact) return
  }
  const entries = Array.from(list.value?.querySelectorAll<HTMLButtonElement>('button') ?? [])
  if (!entries.length) return
  const index = entries.indexOf(document.activeElement as HTMLButtonElement)
  const target =
    key === 'Home'
      ? 0
      : key === 'End'
        ? entries.length - 1
        : key === 'ArrowUp'
          ? index <= 0
            ? entries.length - 1
            : index - 1
          : key === 'ArrowRight'
            ? Math.max(
                0,
                entries.findIndex((el) => el.hasAttribute('aria-current')),
              )
            : (index + 1) % entries.length
  entries[target]?.focus()
}
</script>
<template>
  <div class="doc-folder" :class="{ compact }" @keydown="keys">
    <div class="folder-row">
      <button
        ref="trigger"
        class="folder-toggle"
        :class="{ icon: compact, chosen: active }"
        :aria-label="tr('协作文档')"
        :aria-expanded="opened"
        :aria-controls="!compact || opened ? id : undefined"
        :aria-current="active ? 'page' : undefined"
        :title="compact ? tr('协作文档') : undefined"
        @mousedown="!compact && $event.preventDefault()"
        @click="toggle(!opened)"
      >
        <DocumentIcon />
        <span v-if="!compact" class="doc-entry-label"
          >{{ tr('协作文档') }}<ChevronRight aria-hidden="true"
        /></span>
      </button>
      <button
        v-if="!compact && !archived"
        class="icon folder-create"
        :title="tr('新建文档')"
        :aria-label="tr('在目录中新建文档')"
        @click="create"
      >
        <Plus />
      </button>
    </div>
    <div
      v-if="!compact || opened"
      :id="id"
      ref="body"
      :popover="compact ? 'manual' : undefined"
      :data-orbit-popup="compact ? '' : undefined"
      :inert="!opened"
      role="group"
      :aria-label="tr('文档目录')"
      :class="compact ? 'popover actions-card folder-popup' : 'folder-content'"
    >
      <div class="folder-clip">
        <div v-if="compact" class="row folder-header">
          <DocumentIcon />{{ tr('协作文档') }}
          <button
            v-if="!archived"
            class="icon push"
            :aria-label="tr('在目录中新建文档')"
            :title="tr('新建文档')"
            @click="create"
          >
            <Plus />
          </button>
        </div>
        <div class="folder-list" ref="list">
          <button
            v-for="doc in docs"
            :key="doc.id"
            class="doc-link"
            :aria-current="doc.id === current ? 'page' : undefined"
            :aria-label="doc.name"
            :aria-busy="doc.id === pending"
            @pointerover="describe"
            @focusin="describe"
            @click="select(doc.id)"
          >
            <span class="ellipsis">{{ doc.name }}</span>
            <LoaderCircle v-if="pending === doc.id" class="push waiting" :aria-label="tr('正在打开')" />
          </button>
          <button v-if="!archived && !docs.length" class="doc-link" @click="create">
            <Plus />{{ tr('新建文档') }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
<style scoped>
.doc-folder,
.folder-clip,
.folder-row {
  min-width: 0;
}
.folder-row {
  position: relative;
}
.folder-row .folder-toggle {
  font-weight: 460;
}
.folder-row .folder-toggle:not(.icon) {
  padding-right: 40px;
}
.doc-entry-label {
  display: inline-flex;
  align-items: center;
  gap: var(--s1);
}
.doc-entry-label svg {
  width: 14px;
  height: 14px;
  transition: rotate var(--normal) var(--ease);
}
.folder-toggle[aria-expanded='true'] .doc-entry-label svg {
  rotate: 90deg;
}
.folder-row .folder-create.icon {
  position: absolute;
  top: 50%;
  transform: translateY(-50%);
  right: 5px;
  min-height: 30px;
  width: 30px;
  padding: 0;
  justify-content: center;
  transition:
    opacity var(--fast),
    background var(--fast);
}
.folder-create svg,
.folder-header button svg {
  width: 16px;
  height: 16px;
}
@media (min-width: 760px) and (hover: hover) and (pointer: fine) {
  .folder-row:not(:hover, :focus-within) .folder-create {
    opacity: 0;
  }
}
.folder-content {
  display: grid;
  grid-template-rows: 1fr;
  opacity: 1;
  transition:
    grid-template-rows 160ms var(--ease),
    opacity 130ms var(--ease);
}
.folder-content[inert] {
  grid-template-rows: 0fr;
  opacity: 0;
}
.folder-clip {
  min-height: 0;
  overflow: hidden;
}
.folder-list {
  position: relative;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 2px;
  max-height: clamp(132px, 36dvh, 396px);
  /* Stop at a complete row instead of clipping a title in the drawer. */
  max-height: calc(round(down, clamp(148px, 40dvh, 444px), 37px) + 4px);
  overflow: auto;
  padding-block: 2px 4px;
  scrollbar-width: thin;
  overscroll-behavior: contain;
}
.doc-folder .folder-list .doc-link {
  text-align: left;
  min-width: 0;
  min-height: 35px;
  padding: 6px 10px 6px 42px;
  border-radius: 8px;
  line-height: 1.45;
  font-size: var(--body);
  color: var(--muted-ink);
  font-weight: var(--regular);
  gap: 6px;
}
.doc-folder .folder-list .doc-link[aria-current] {
  background: color-mix(in srgb, var(--ink) 9%, transparent);
  color: var(--ink);
  font-weight: var(--medium);
}
@media (hover: hover) {
  .doc-folder .folder-list .doc-link:not([aria-current]):hover {
    background: color-mix(in srgb, var(--ink) 4%, transparent);
    color: var(--ink);
  }
}
.doc-link:focus-visible {
  outline-offset: -2px;
}
.doc-link .waiting {
  width: 14px;
  height: 14px;
  animation: folder-spin 1s linear infinite;
}
@keyframes folder-spin {
  to {
    transform: rotate(360deg);
  }
}
.folder-header {
  padding: 0 4px 4px 10px;
  gap: 10px;
  min-height: 36px;
  font-weight: var(--medium);
}
.folder-header > svg {
  color: var(--sub);
}
.folder-header .icon {
  width: 32px;
  justify-content: center;
  padding: 0;
}
.folder-popup .folder-list {
  max-height: min(384px, 50dvh);
  max-height: calc(round(down, min(384px, 50dvh), 40px) + 4px);
}
.folder-popup .folder-list .doc-link {
  padding-left: 12px;
  margin-top: 0;
  min-height: 38px;
}
.folder-popup {
  width: 292px;
}
@media (max-width: 759px), (pointer: coarse) {
  .folder-list {
    max-height: calc(round(down, clamp(138px, 100dvh - 468px, 460px), 46px) + 4px);
  }
  .folder-row .folder-create.icon {
    right: 0;
    width: 40px;
    min-height: var(--touch);
  }
  .doc-folder .folder-list .doc-link {
    min-height: var(--touch);
  }
}
@media (prefers-reduced-motion: reduce) {
  .folder-content {
    transition: none;
  }
}
</style>
