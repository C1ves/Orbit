<script setup lang="ts">
import { tr } from '../i18n'

import { ref, computed, nextTick, watch, onBeforeUnmount, onMounted, type Component } from 'vue'
import {
  Search,
  Plus,
  Paperclip,
  CircleCheck,
  ArrowUp,
  ArrowDown,
  CornerDownLeft,
  CloudOff,
  X,
} from '@lucide/vue'
import {
  BoardIcon,
  DiscussionIcon,
  InboxIcon,
  CanvasIcon,
  DocumentIcon,
  LibraryIcon,
  PeopleIcon,
  SettingsIcon,
  SparkIcon,
} from '../shared/productIcons'
import { useSearch } from './search'
import { openInbox } from '../messages/inbox'
import { states } from '../labels'
import { type Hit } from '@orbit/contracts'
import { board, archived } from './data'
import { useChat } from '../assistant/chat'
import { openTask, taskForm, ask } from './panels'
import { offline } from '../desktop/status'
import { reducedMotion } from '../shared/display'

type Option = {
  name: string
  group: string
  note?: string
  preview?: string
  icon: Component
  run: () => void
}
const emit = defineEmits<{ go: [path: string]; close: [] }>()
const dialog = ref<HTMLDialogElement>(),
  input = ref<HTMLInputElement>(),
  list = ref<HTMLElement>()
const active = ref(0)
const { query, hits, more, load, error, loading, missing } = useSearch(true)
const { canChat } = useChat()
const term = computed(() => query.value.trim().toLowerCase())
const label = {
  get file() {
    return tr('共享文件')
  },
  get folder() {
    return tr('文件夹')
  },
  get doc() {
    return tr('文档')
  },
  get canvas() {
    return tr('白板')
  },
  get task() {
    return tr('任务')
  },
}
const icons = {
  task: CircleCheck,
  doc: DocumentIcon,
  canvas: CanvasIcon,
  file: Paperclip,
  folder: LibraryIcon,
}

function go(path: string) {
  emit('go', '/' + board.value!.project.id + '/' + path)
}
function hitOption(hit: Hit): Option {
  return {
    name: hit.name,
    group: tr('搜索结果'),
    preview: hit.snippet.trim().replace(/\s+/g, ' '),
    note: hit.kind === 'task' ? '#' + hit.num : label[hit.kind],
    icon: icons[hit.kind],
    run: () => {
      if (hit.kind === 'task') return openTask(hit.id)
      if (hit.kind === 'file') return go('files?file=' + hit.id)
      if (hit.kind === 'folder') return go('files/' + hit.id)
      go(hit.kind + '/' + hit.id + (hit.source ? '?source=' + encodeURIComponent(hit.source) : ''))
    },
  }
}
const results = computed<Option[]>(() => {
  if (!board.value) return []
  const { tasks, resources } = board.value
  const actions: Option[] = []
  if (!archived.value && !offline.value)
    actions.push({
      name: tr('新建任务'),
      group: tr('快捷操作'),
      icon: Plus,
      run: () => (taskForm.value = {}),
    })
  if (canChat.value && !offline.value)
    actions.push({ name: tr('Pi 项目助手'), group: tr('快捷操作'), icon: SparkIcon, run: () => ask() })
  actions.push(
    { name: tr('任务看板'), group: tr('前往'), icon: BoardIcon, run: () => go('board') },
    { name: tr('共享文件'), group: tr('前往'), icon: LibraryIcon, run: () => go('files') },
  )
  if (!offline.value)
    actions.push(
      {
        name: tr('项目成员'),
        group: tr('前往'),
        note: tr('项目设置'),
        icon: PeopleIcon,
        run: () => go('settings/members'),
      },
      { name: tr('项目设置'), group: tr('前往'), icon: SettingsIcon, run: () => go('settings/general') },
      { name: tr('项目交流'), group: tr('前往'), icon: DiscussionIcon, run: () => go('discussion') },
      { name: tr('消息中心'), group: tr('前往'), icon: InboxIcon, run: openInbox },
    )
  if (term.value)
    return [
      ...actions.filter((o) => o.name.toLowerCase().includes(term.value)),
      ...hits.value.map(hitOption),
    ]
  return [
    ...actions,
    ...resources.slice(0, 8).map((r) => ({
      name: r.name,
      group: tr('文档与白板'),
      icon: icons[r.kind],
      note: label[r.kind],
      run: () => go(r.kind + '/' + r.id),
    })),
    ...tasks
      .filter((t) => !t.archived)
      .slice(0, 8)
      .map((t) => ({
        name: t.title,
        group: tr('近期任务'),
        note: '#' + t.num + ' · ' + states[t.state],
        icon: CircleCheck,
        run: () => openTask(t.id),
      })),
  ]
})
function select(index: number, follow = false) {
  const container = list.value
  if (!container || !results.value[index] || index === active.value) return
  const from = container.querySelector<HTMLElement>('#command-' + active.value)
  const to = container.querySelector<HTMLElement>('#command-' + index)
  const shift =
    !reducedMotion.value && from && to && Math.abs(index - active.value) === 1
      ? Math.max(-52, Math.min(52, from.offsetTop - to.offsetTop))
      : 0
  container.style.setProperty('--cursor-shift', shift + 'px')
  active.value = index
  if (follow)
    void nextTick(() => {
      if (index === active.value) to?.scrollIntoView({ block: 'nearest' })
    })
}
function move(step: number) {
  const n = results.value.length
  if (n) select((active.value + n + step) % n, true)
}
function nextPage(step: number) {
  const parent = list.value
  if (!parent) return
  const options = parent.querySelectorAll<HTMLElement>('[role=option]')
  const current = options[active.value]
  if (!current) return
  let index = active.value
  while (
    options[index + step] &&
    Math.abs(options[index].offsetTop - current.offsetTop) < parent.clientHeight - current.offsetHeight
  )
    index += step
  select(index, true)
}
function key(e: KeyboardEvent) {
  if (e.isComposing || e.altKey || e.metaKey || e.ctrlKey) return
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault()
    move(e.key === 'ArrowDown' ? 1 : -1)
  } else if (e.key === 'PageUp' || e.key === 'PageDown') {
    e.preventDefault()
    nextPage(e.key === 'PageUp' ? -1 : 1)
  } else if (e.key === 'Enter') {
    e.preventDefault()
    run(active.value)
  }
}
function close() {
  dialog.value?.close()
  emit('close')
}
function run(index: number) {
  const item = results.value[index]
  if (!item) return
  close()
  item.run()
}
function clear() {
  query.value = ''
  input.value?.focus()
}
watch([query, offline], () => {
  list.value?.style.removeProperty('--cursor-shift')
  active.value = 0
  list.value?.scrollTo(0, 0)
})
watch(
  () => results.value.length,
  (n) => {
    if (active.value >= n) active.value = 0
  },
)
onMounted(() => dialog.value!.showModal())
onBeforeUnmount(() => dialog.value?.close())
</script>
<template>
  <dialog
    ref="dialog"
    class="commands"
    :aria-label="tr('搜索与命令')"
    @click.self="close"
    @cancel.prevent="close"
  >
    <div class="command-query">
      <Search aria-hidden="true" />
      <input
        ref="input"
        autofocus
        v-model="query"
        name="project-search"
        :aria-label="tr('搜索与命令')"
        :placeholder="offline ? tr('搜索本机副本…') : tr('搜索当前项目或执行命令…')"
        autocomplete="off"
        :spellcheck="false"
        role="combobox"
        aria-autocomplete="list"
        aria-controls="commands-list"
        aria-expanded="true"
        :aria-activedescendant="results[active] ? 'command-' + active : undefined"
        @keydown="key"
      />
      <button v-if="query" class="icon" :aria-label="tr('清空搜索')" @click="clear"><X /></button>
      <button class="command-close" :aria-label="tr('关闭搜索')" @click="close"><kbd>Esc</kbd></button>
    </div>
    <section ref="list" role="listbox" id="commands-list" :aria-label="tr('结果')" :aria-busy="loading">
      <template v-for="(item, i) in results" :key="i">
        <div v-if="!i || item.group !== results[i - 1].group" class="result-heading" role="presentation">
          {{ item.group }}
        </div>
        <button
          role="option"
          :id="'command-' + i"
          tabindex="-1"
          :aria-selected="active === i"
          @pointermove="select(i)"
          @mousedown.prevent
          @click="run(i)"
        >
          <component :is="item.icon" aria-hidden="true" />
          <span class="result-text">
            <span>{{ item.name }}</span><small v-if="item.preview">{{ item.preview }}</small>
          </span>
          <span v-if="item.note" class="command-note">{{ item.note }}</span>
        </button>
      </template>
      <p v-if="error" class="error" role="alert">{{ error }}</p>
      <p v-else-if="!results.length" class="muted" role="status">
        {{ loading ? tr('搜索中…') : offline ? tr('本机没有匹配结果') : tr('无匹配结果') }}
      </p>
    </section>
    <div v-if="more || missing || error" class="command-status">
      <span v-if="missing" role="status">{{ missing }} {{ tr('份内容尚未缓存') }}</span>
      <button v-if="more || error" class="text push" :disabled="loading" @click="load(more ?? 0)">
        {{ error ? tr('重试') : loading ? tr('正在加载…') : tr('更多结果') }}
      </button>
    </div>
    <footer>
      <span v-if="offline" role="status" class="command-offline"><CloudOff />{{ tr('本机搜索') }}</span>
      <span v-else-if="board" class="ellipsis" :title="board.project.name">{{
        board.project.name
      }}</span>
      <span class="command-keys"
        ><ArrowUp /><ArrowDown />{{ tr('选择') }}<CornerDownLeft />{{ tr('打开') }}</span
      >
    </footer>
  </dialog>
</template>
<style scoped>
.commands {
  width: 634px;
  max-height: min(78dvh, 664px);
  background: var(--material);
  margin-top: min(12dvh, 110px);
  padding: 0;
  overflow: hidden;
}
.commands[open] {
  display: flex;
  flex-direction: column;
}
.commands::backdrop {
  background: rgb(16 24 42 / 31%);
  backdrop-filter: blur(2px);
}
.command-query,
.commands footer,
.command-status {
  display: flex;
  align-items: center;
  padding: var(--s3) var(--s5);
  gap: var(--s2);
  color: var(--sub);
}
.command-query {
  border-bottom: 1px solid var(--line);
}
.command-query > svg {
  width: 21px;
  height: 21px;
}
.command-query input {
  background: none;
  color: var(--ink);
  border: 0;
  box-shadow: none;
  padding: var(--s2) var(--s1);
  font-size: 1rem;
}
.command-query:focus-within > svg {
  color: var(--accent);
}
.command-close {
  min-height: 32px;
  color: var(--sub);
  padding: 0 var(--s1);
}
.command-close kbd {
  display: inline-flex;
  padding: 2px 6px;
  font: inherit;
  font-size: var(--tiny);
  border: 1px solid var(--line);
  border-radius: 5px;
}
.commands section {
  min-height: 0;
  overflow: auto;
  padding: 0 var(--s2) var(--s2);
  overscroll-behavior: contain;
  scrollbar-width: thin;
  scroll-padding: var(--s2);
}
.result-heading {
  font-weight: var(--medium);
  font-size: var(--tiny);
  color: var(--sub);
  padding: var(--s4) var(--s3) var(--s1);
}
.commands [role='option'] {
  isolation: isolate;
  position: relative;
  width: 100%;
  justify-content: flex-start;
  gap: var(--s3);
  min-height: 42px;
  text-align: left;
  font-weight: var(--regular);
  border-radius: var(--r2);
  padding-block: var(--s2);
  white-space: normal;
}
.commands [role='option'] > svg {
  flex: none;
  width: 19px;
  height: 19px;
  color: var(--sub);
}
.commands [role='option']:enabled:hover {
  background: transparent;
}
.commands [aria-selected='true']::before {
  content: '';
  position: absolute;
  z-index: -1;
  inset: 0;
  background: var(--active);
  border-radius: inherit;
}
.commands [aria-selected='true'] > svg {
  color: var(--accent);
}
@media (prefers-reduced-motion: no-preference) {
  :root:not([data-motion='reduce']) .commands [aria-selected='true']::before {
    animation: follow-command var(--fast) var(--ease);
  }
}
@keyframes follow-command {
  from {
    translate: 0 var(--cursor-shift, 0px);
  }
}
@media (forced-colors: active) {
  .commands [aria-selected='true'] {
    outline: 2px solid Highlight;
    outline-offset: -2px;
  }
}
.result-text {
  flex: 1;
  min-width: 0;
}
.result-text span,
.result-text small {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  overflow-wrap: anywhere;
}
.result-text small {
  margin-top: var(--s1);
  font-size: var(--caption);
  color: var(--muted-ink);
}
.command-note {
  color: var(--sub);
  text-align: end;
  font-size: var(--tiny);
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
.commands section p {
  text-align: center;
  margin: var(--s10) var(--s5);
}
.commands footer,
.command-status {
  font-size: var(--tiny);
  justify-content: space-between;
  border-top: 1px solid var(--line);
}
.command-status {
  padding-block: var(--s1);
}
.command-keys,
.command-offline {
  display: flex;
  align-items: center;
  gap: var(--s1);
  flex: none;
}
.commands footer svg {
  width: 14px;
  height: 14px;
}
.command-keys svg:last-child {
  margin-left: var(--s2);
}
@media (max-width: 500px) {
  .commands {
    margin-top: 5dvh;
    max-height: 90dvh;
  }
  .commands .command-query,
  .commands footer,
  .command-status {
    padding-inline: var(--s3);
  }
  .commands [role='option'] {
    gap: var(--s2);
    padding-inline: var(--s2);
    min-height: var(--touch);
  }
  .commands .command-keys {
    display: none;
  }
}
</style>
