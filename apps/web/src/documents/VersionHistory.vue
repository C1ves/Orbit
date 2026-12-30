<script setup lang="ts">
import { tr, locale } from '../i18n'

import { randomUUID, copyText } from '../shared/browser'
import { press } from '../shared/press'
import { stepTools } from '../editors/toolNavigation'
import { archived } from '../projects/data'
import { computed, onMounted, ref, nextTick, onBeforeUnmount, watch } from 'vue'
import { comparison, contextualRows } from './comparison'
import {
  UnfoldVertical,
  FoldVertical,
  ArrowLeft,
  Columns2,
  Rows2,
  CodeXml,
  ChevronRight,
  FileText,
  Bookmark,
  History,
  RefreshCw,
  BookmarkPlus,
  Copy,
  RotateCcw,
  ChevronDown,
  ChevronUp,
} from '@lucide/vue'
import { api, HttpError } from '../shared/api'
import { who, resource, project, refresh } from '../projects/data'
import { errorMessage, say } from '../shared/feedback'
import Dialog from '../shared/Dialog.vue'
import type { Room } from '../editors/useRoom'
import { render } from './preview'
import { fileTarget } from './documentFiles'
import { useLibrary } from '../files/library'

const props = defineProps<{ room: Room; id: number; source: string; edition?: number }>()
const lib = useLibrary()
function previewFile(event: MouseEvent) {
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
  const href = (event.target as Element).closest('a')?.getAttribute('href')
  const target = href && fileTarget(href, lib.p)
  if (!target) return
  event.preventDefault()
  void lib.preview(target)
}
const emit = defineEmits<{ close: [] }>()
const path = project.value + '/resources/' + props.id + '/versions'
const kinds = {
  get initial() {
    return tr('初始快照')
  },
  get edit() {
    return tr('自动保存')
  },
  get named() {
    return tr('命名版本')
  },
  get before() {
    return tr('恢复前')
  },
  get restore() {
    return tr('恢复完成')
  },
}
type Entry = {
  id: number
  kind: keyof typeof kinds
  authors: number[]
  title?: string
  agentName?: string
  captured: string
  added: number | null
  removed: number
  restored_from?: number
}
type Preview = { value: string; current: string; base: string; target: string; captured: string }
const list = ref<Entry[]>([]),
  selected = ref<Entry>(),
  preview = ref<Preview>(),
  error = ref(''),
  busy = ref(false),
  stale = ref(false)
const naming = ref(false),
  title = ref(''),
  confirming = ref(false),
  showList = ref(true),
  showDiff = ref(true)
const viewer = ref<HTMLElement>()
const changeIndex = ref(0)
const screen = ref<HTMLElement>()
const raw = ref(false),
  split = ref(true)
const day = (value: string) =>
  new Date(value).toLocaleDateString(locale.value, { year: 'numeric', month: 'long', day: 'numeric' })
const clock = (value: string) =>
  new Date(value).toLocaleTimeString(locale.value, {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
const diff = computed(() =>
  comparison(preview.value?.value || '', preview.value?.current || '', raw.value),
)
const expanded = ref(new Set<number>())
const displayed = computed(() => contextualRows(diff.value, expanded.value))
function toggleLayout() {
  split.value = !split.value
  nextTick(() => showChange(0))
}
const changeCount = computed(() => diff.value.count)
const canCopy = ref(false)
function selectedText() {
  const selection = window.getSelection()
  return selection &&
    !selection.isCollapsed &&
    viewer.value?.contains(selection.anchorNode) &&
    viewer.value.contains(selection.focusNode)
    ? selection.toString()
    : ''
}
function selectionChanged() {
  canCopy.value = !!selectedText()
}
function toggleFold(start: number) {
  if (expanded.value.has(start)) expanded.value.delete(start)
  else expanded.value.add(start)
}
function changeView(changes: boolean) {
  if (showDiff.value === changes) return
  canCopy.value = false
  showDiff.value = changes
  nextTick(() => {
    if (viewer.value) viewer.value.scrollTop = 0
    if (changes && changeIndex.value > 0) showChange(0)
  })
}
function toggleSource() {
  canCopy.value = false
  expanded.value.clear()
  raw.value = !raw.value
  changeIndex.value = Math.min(changeIndex.value, Math.max(0, changeCount.value - 1))
  nextTick(() => showChange(0))
}
function showChange(step: number) {
  const items = viewer.value?.querySelectorAll<HTMLElement>('.modified')
  if (!items?.length) return
  changeIndex.value = (changeIndex.value + step + items.length) % items.length
  items[changeIndex.value].scrollIntoView({ block: 'center' })
}
const changed = computed(
  () => stale.value || (!!preview.value && props.source !== preview.value.current),
)
const stamp = (s: string) => new Date(s).toLocaleString(locale.value, { hour12: false })
let seq = 0,
  requestId = randomUUID()
async function load() {
  list.value = await api<Entry[]>(path)
}
async function compare(e: Entry, initial = false) {
  canCopy.value = false
  expanded.value.clear()
  const ticket = ++seq
  error.value = ''
  selected.value = e
  changeIndex.value = 0
  showList.value = initial
  preview.value = undefined
  stale.value = false
  requestId = randomUUID()
  try {
    const result = await api<Preview>(path + '/' + e.id)
    if (ticket === seq) {
      preview.value = result
      await nextTick()
      if (viewer.value) {
        const diff = viewer.value.querySelector<HTMLElement>('.modified')
        const y = diff ? diff.getBoundingClientRect().top - viewer.value.getBoundingClientRect().top : 0
        viewer.value.scrollTop = y > viewer.value.clientHeight - 100 ? Math.max(0, y - 100) : 0
      }
    }
  } catch (e) {
    if (ticket === seq) error.value = errorMessage(e)
  }
}
async function save() {
  if (busy.value) return
  busy.value = true
  try {
    await props.room.waitForSync()
    const { id } = await api(path, { key: randomUUID(), title: title.value })
    naming.value = false
    title.value = ''
    await load()
    await compare(list.value.find((e) => e.id === id)!)
  } catch (e) {
    error.value = errorMessage(e)
    naming.value = false
  } finally {
    busy.value = false
  }
}
async function restore() {
  if (busy.value || changed.value || !preview.value || !selected.value) return
  busy.value = true
  error.value = ''
  try {
    await props.room.waitForSync()
    const { base, target } = preview.value
    await api(path + '/' + selected.value.id + '/restore', { key: requestId, base, target })
    say(tr('已恢复，原稿保留在版本历史中'))
    emit('close')
    await refresh()
  } catch (e) {
    if (e instanceof HttpError && e.status === 409) stale.value = true
    error.value = errorMessage(e)
  } finally {
    busy.value = false
    confirming.value = false
  }
}
async function copyPart() {
  const value = selectedText()
  if (!value) {
    say(tr('请先选中要复制的文字'))
    return
  }
  try {
    await copyText(value)
    say(tr('已复制选区'))
  } catch {
    say(tr('复制失败，请使用系统复制'))
  }
}
async function start() {
  error.value = ''
  try {
    await load()
    if (props.edition) {
      const version = list.value.find((e) => e.id === props.edition)
      if (!version) throw Error(tr('交付版本不可用'))
      await compare(version)
      changeView(false)
    } else if (list.value.length) {
      await compare(list.value[0], true)
      if (seq === 1 && preview.value && preview.value.current === preview.value.value && list.value[1])
        await compare(list.value[1], true)
    }
  } catch (e) {
    error.value = errorMessage(e)
  }
}
// File previews are native modal dialogs owned by the project shell. While
// one is open it traps focus itself and must not inherit the shell's inert.
function disableShell(disabled: boolean) {
  const shell = document.querySelector<HTMLElement>('.shell')
  if (shell) shell.inert = disabled
}
watch(lib.place, (target) => disableShell(!target))
onMounted(() => {
  document.addEventListener('selectionchange', selectionChanged)
  disableShell(!lib.place.value)
  screen.value?.focus({ preventScroll: true })
  void start()
})
onBeforeUnmount(() => {
  document.removeEventListener('selectionchange', selectionChanged)
  disableShell(false)
})
</script>
<template>
  <Teleport to="body">
    <section
      ref="screen"
      class="versions"
      :class="{ choosing: showList }"
      :aria-label="tr('版本历史')"
      role="dialog"
      aria-modal="true"
      tabindex="-1"
      @keydown.esc.stop="!busy && !confirming && !naming && emit('close')"
    >
      <header class="history-bar row" @click.capture="press">
        <button
          v-if="!showList"
          class="icon back-list"
          :aria-label="tr('返回版本列表')"
          @click="showList = true"
        >
          <ArrowLeft />
        </button>
        <button
          class="icon quit"
          :aria-label="tr('关闭历史')"
          :title="tr('返回文档')"
          :disabled="busy"
          @click="emit('close')"
        >
          <ArrowLeft />
        </button>
        <span class="sep"></span>
        <FileText class="file-icon" />
        <strong class="ellipsis">{{ resource(id)?.name }}</strong>
        <ChevronRight class="crumb-arrow" />
        <span class="location">{{ tr('版本历史') }}</span>
        <button
          v-if="!showList && canCopy"
          class="icon mobile-copy push"
          :aria-label="tr('复制选区')"
          :title="tr('复制选区')"
          @mousedown.prevent
          @click="copyPart"
        >
          <Copy />
        </button>
        <button
          v-if="!archived"
          class="new-bookmark push"
          :disabled="busy"
          :aria-label="tr('命名当前版本')"
          :title="tr('命名当前版本')"
          @click="naming = true"
        >
          <BookmarkPlus /><span>{{ tr('命名当前版本') }}</span>
        </button>
        <button
          v-if="preview && !archived"
          class="primary restore"
          :disabled="busy || changed || preview.value === preview.current"
          @click="confirming = true"
        >
          <RotateCcw />{{ tr('恢复此版本') }}
        </button>
      </header>
      <aside class="timeline">
        <div class="timeline-heading row">
          <History />{{ tr('版本历史') }}<span class="total">{{ list.length }}</span>
        </div>
        <div class="snapshots">
          <template v-for="(e, i) in list" :key="e.id">
            <h3 v-if="!i || day(list[i - 1].captured) !== day(e.captured)">{{ day(e.captured) }}</h3>
            <button :aria-pressed="selected?.id === e.id" :disabled="busy" @click="compare(e)">
              <span class="milestone"
                ><Bookmark v-if="e.title" /><RotateCcw v-else-if="e.kind === 'restore'" /><i v-else></i
              ></span>
              <span class="snapshot-body">
                <span class="line row"
                  ><b>{{ e.title || kinds[e.kind] }}</b
                  ><time class="push" :title="stamp(e.captured)">{{ clock(e.captured) }}</time></span
                >
                <span v-if="e.authors.length" class="authors row">
                  <span class="ellipsis"
                    >{{ e.authors.map(who).join('、')
                    }}{{ e.agentName ? ' · ' + e.agentName : '' }}</span
                  >
                </span>
                <span class="summary-line row" v-if="e.added || e.removed"
                  ><span v-if="e.added" class="gain">+{{ e.added }}</span
                  ><span v-if="e.removed" class="loss">−{{ e.removed }}</span
                  >{{ tr('字') }}</span
                >
              </span>
            </button>
          </template>
          <p v-if="error && !list.length" class="error">
            {{ error }} <button @click="start">{{ tr('重试') }}</button>
          </p>
        </div>
      </aside>
      <main class="past">
        <template v-if="preview">
          <div class="row compare-tools" @click.capture="press" @keydown="stepTools">
            <div class="segmented editor-toggle" role="group" :aria-label="tr('查看版本')">
              <button :aria-pressed="showDiff" @click="changeView(true)">{{ tr('对比当前') }}</button>
              <button :aria-pressed="!showDiff" @click="changeView(false)">{{ tr('旧稿全文') }}</button>
            </div>
            <template v-if="showDiff">
              <button
                class="icon layout-toggle"
                :aria-pressed="split"
                :title="split ? tr('切换为单栏') : tr('切换为并排')"
                :aria-label="split ? tr('切换为单栏') : tr('切换为并排')"
                @click="toggleLayout"
              >
                <Columns2 v-if="split" /><Rows2 v-else />
              </button>
              <button
                class="icon source-toggle"
                :aria-pressed="raw"
                :aria-label="tr('对比 Markdown 源码')"
                :title="tr('对比 Markdown 源码')"
                @click="toggleSource"
              >
                <CodeXml />
              </button>
            </template>
            <div
              class="push row stepper"
              v-if="showDiff && changeCount"
              :data-many="changeCount > 99 ? '' : undefined"
            >
              <button
                class="icon"
                :aria-label="tr('上一处差异')"
                :title="tr('上一处差异')"
                @click="showChange(-1)"
              >
                <ChevronUp />
              </button>
              <span
                aria-live="polite"
                :aria-label="tr('第 {0} 处，共 {1} 处改动', changeIndex + 1, changeCount)"
                >{{ changeIndex + 1 }} / {{ changeCount }}</span
              >
              <button
                class="icon"
                :aria-label="tr('下一处差异')"
                :title="tr('下一处差异')"
                @click="showChange(1)"
              >
                <ChevronDown />
              </button>
            </div>
            <span class="push muted" v-else-if="showDiff">{{ tr('与当前一致') }}</span>
            <button
              class="icon copy"
              :class="{ push: !showDiff }"
              :aria-label="tr('复制选区')"
              :title="tr('复制选区')"
              :disabled="!canCopy"
              @mousedown.prevent
              @click="copyPart"
            >
              <Copy />
            </button>
          </div>
          <p class="change-alert" v-if="changed" role="status">
            <RefreshCw />{{ tr('当前文档已变化') }}
            <button class="text" @click="compare(selected!)">{{ tr('重新比较') }}</button>
          </p>
          <div class="compare-panes" :class="{ split: showDiff && split }">
            <div class="version-captions" :class="{ whole: !showDiff }">
              <div class="row">
                <i v-if="showDiff" class="version-mark old"></i
                ><b class="ellipsis">{{ selected?.title || kinds[selected!.kind] }}</b
                ><time>{{ stamp(preview.captured) }}</time>
              </div>
              <div v-if="showDiff" class="row">
                <i class="version-mark now"></i><b>{{ tr('当前正文') }}</b>
              </div>
            </div>
            <div ref="viewer" class="version-scroll">
              <div v-if="showDiff" class="diff-lines" :class="{ sourceCode: diff.source }">
                <template v-for="part in displayed" :key="(part.row ? 'row-' : 'fold-') + part.start"
                  ><button
                    v-if="!part.row"
                    class="folded"
                    :aria-expanded="expanded.has(part.start)"
                    @click="toggleFold(part.start)"
                  >
                    <FoldVertical v-if="expanded.has(part.start)" /><UnfoldVertical v-else />
                    {{ expanded.has(part.start) ? tr('收起') : tr('展开') }} {{ part.hidden }}
                    {{ diff.source ? tr('行') : tr('段') }}{{ tr('未改动内容') }}
                  </button>
                  <div
                    v-else
                    class="diff-row"
                    :class="{
                      modified: part.row.index >= 0,
                      active: part.row.index === changeIndex,
                      syntax: part.row.syntaxOnly,
                    }"
                  >
                    <section
                      class="passage older"
                      :class="{ empty: !part.row.old }"
                      :data-sign="part.row.index >= 0 && part.row.old ? '−' : ''"
                    >
                      <div v-html="part.row.old"></div>
                    </section>
                    <section
                      class="passage newer"
                      :class="{ empty: !part.row.current }"
                      :data-sign="part.row.index >= 0 && part.row.current ? '+' : ''"
                    >
                      <div v-html="part.row.current"></div>
                    </section></div
                ></template>
              </div>
              <div
                class="preview"
                v-else
                @click="previewFile"
                v-html="render(preview.value, new Map())"
              ></div>
            </div>
          </div>
          <footer v-if="!archived" class="row mobile-restore">
            <button
              class="primary"
              :disabled="busy || changed || preview.value === preview.current"
              @click="confirming = true"
            >
              <RotateCcw />{{ tr('恢复此版本') }}
            </button>
          </footer>
        </template>
        <p v-else-if="!error" class="loading muted" role="status">{{ tr('正在读取版本…') }}</p>
        <p class="error" v-if="error">
          {{ error }}
          <button v-if="!preview && selected" @click="compare(selected)">{{ tr('重试') }}</button>
        </p>
      </main>

      <Dialog v-if="naming" :title="tr('命名当前版本')" @close="naming = false"
        ><form @submit.prevent="save">
          <label
            >{{ tr('版本名称') }}<input required autofocus maxlength="100" v-model.trim="title"
          /></label>
          <footer>
            <button class="primary" :disabled="!title || busy">{{ tr('保存版本') }}</button>
          </footer>
        </form></Dialog
      >
      <Dialog v-if="confirming && preview" :title="tr('恢复此版本')" @close="confirming = false">
        <p>
          {{ tr('所有协作者的正文将恢复到') }}
          {{ stamp(preview.captured) }}{{ tr('。当前稿会保存在版本历史中，任务状态和讨论不变。') }}
        </p>
        <p v-if="changed" class="error">{{ tr('当前文档已变化，请重新比较。') }}</p>
        <footer>
          <button @click="confirming = false">{{ tr('取消') }}</button><button
            class="primary"
            :disabled="busy || changed"
            @click="restore"
          >
            {{ tr('确认恢复') }}
          </button>
        </footer>
      </Dialog>
    </section></Teleport
  >
</template>
<style src="./history.css"></style>
