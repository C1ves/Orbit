<script setup lang="ts">
import { tr } from '../i18n'

import { copyText } from '../shared/browser'
import { ref, computed, onBeforeUnmount } from 'vue'
import { useRouter, useRoute } from 'vue-router'
import {
  Maximize2,
  Plus,
  History,
  Trash2,
  Copy,
  Sparkles,
  FilePenLine,
  Shapes,
  ScanText,
} from '@lucide/vue'
import type { Attachment } from '@orbit/contracts'
import { useChat, scopeDetails } from './chat'
import { useLibrary } from '../files/library'
import { useFeed } from './feed'
import { board, task, resource } from '../projects/data'
import { useToolbar } from '../projects/panels'
import MarkdownText from './MarkdownText.vue'
import { attempt, say, dateTime } from '../shared/feedback'
import Dialog from '../shared/Dialog.vue'
import Deliverable from './Deliverable.vue'
import Composer from './Composer.vue'
import WebSources from './WebSources.vue'
defineProps<{ actions?: HTMLElement }>()
const router = useRouter(),
  route = useRoute(),
  toolbar = useToolbar()
const full = computed(() => route.name === 'pi')
const {
  outputs,
  config,
  canChat,
  canSeeHistory,
  selected,
  threads,
  historyError,
  thread,
  messages,
  error,
  progress,
  loading,
  busy,
  choose,
  remove,
  jump,
  retry,
  catalog,
  grant,
} = useChat()
const { feed, scroll, older, earlier, fetching } = useFeed()
const historyOpen = ref(false),
  composer = ref<InstanceType<typeof Composer>>()
function closeHistory() {
  historyOpen.value = false
  historyError.value = ''
}
// Browsers that overlay the keyboard leave 100dvh unchanged. Reduce just the
// chat column so the work surface, editor cursor and saved scroll stay put.
const viewport = window.visualViewport
const inset = ref(0)
function adjustKeyboard() {
  const gap =
    viewport && viewport.scale === 1 ? window.innerHeight - viewport.height - viewport.offsetTop : 0
  inset.value = gap > 80 ? Math.round(gap) : 0
}
adjustKeyboard()
viewport?.addEventListener('resize', adjustKeyboard)
viewport?.addEventListener('scroll', adjustKeyboard)
onBeforeUnmount(() => {
  viewport?.removeEventListener('resize', adjustKeyboard)
  viewport?.removeEventListener('scroll', adjustKeyboard)
})
const names = (a: Attachment) =>
  'task' in a
    ? task(a.task)
      ? '#' + task(a.task)!.num + ' ' + task(a.task)!.title
      : tr('任务已移除')
    : resource(a.resource)
      ? resource(a.resource)!.name + ' · ' + a.text
      : tr('来源已移除')
const lib = useLibrary()
const fresh = computed(
  () => !messages.value.length && !loading.value && !busy.value && config.value && !config.value.reason,
)
const topic = computed(
  () =>
    threads.value.find((t) => t.id === thread.value)?.title ||
    messages.value.find((m) => m.role === 'user')?.body,
)

async function retryLast() {
  await retry()
  composer.value?.focus()
}
async function copy(text: string) {
  await copyText(text)
  say(tr('已复制'))
}
</script>
<template>
  <Teleport v-if="full ? toolbar : actions" :to="(full ? toolbar : actions)!"
    ><div class="row">
      <span class="topic ellipsis" v-if="full && topic" :title="topic">{{ topic }}</span>
      <div class="chat-actions row push">
        <button
          v-if="canChat || canSeeHistory"
          :title="tr('对话历史')"
          :aria-label="tr('历史')"
          :class="{ icon: !full }"
          @click="
            () => {
              historyOpen = true
              catalog()
            }
          "
        >
          <History /><span v-if="full">{{ tr('历史') }}</span>
        </button>
        <button
          v-if="canChat"
          :title="tr('新对话')"
          :aria-label="tr('新对话')"
          :class="{ icon: !full, outline: full }"
          :disabled="busy"
          @click="choose()"
        >
          <Plus /><span v-if="full">{{ tr('新对话') }}</span>
        </button>
        <button
          class="icon push"
          v-if="!full"
          :aria-label="tr('展开对话')"
          :title="tr('展开对话')"
          @click="router.push({ path: '/' + board!.project.id + '/pi', query: { thread } })"
        >
          <Maximize2 />
        </button>
      </div></div
  ></Teleport>
  <div class="assistant" :class="{ full, fresh }" :style="{ marginBottom: inset + 'px' }">
    <div v-show="!fresh" class="feed" ref="feed" @scroll="scroll">
      <div class="paper">
        <div v-if="!messages.length && !loading && config?.reason" class="blank">
          <h2>{{ tr(config.reason) }}</h2>
          <div class="row">
            <button
              v-if="config.manage && !board!.project.archived"
              class="primary"
              @click="router.push('/' + board!.project.id + '/settings/pi')"
            >
              {{ tr('配置 Pi') }}
            </button>
            <button class="outline" @click="catalog">{{ tr('刷新') }}</button>
          </div>
        </div>
        <div class="before" v-if="earlier">
          <button :disabled="fetching" @click="older">
            {{ fetching ? tr('加载中…') : tr('查看更早的消息') }}
          </button>
        </div>
        <section
          :data-message="m.id"
          :class="m.role === 'user' ? 'user' : 'answer'"
          v-for="(m, i) in messages"
          :key="m.id"
        >
          <template v-if="m.role === 'user'">
            <div
              class="attachments"
              v-if="
                m.data.attachments?.length ||
                m.data.files?.length ||
                m.data.reference ||
                m.data.currentCanvas ||
                m.data.ink
              "
            >
              <span class="ellipsis" v-if="m.data.reference"
                ><FilePenLine /> {{ m.data.reference.title }}</span
              >
              <span class="ellipsis" v-if="m.data.currentCanvas"
                ><Shapes /> {{ resource(m.data.currentCanvas)?.name || tr('白板已移除') }}</span
              >
              <span v-if="m.data.ink" class="ellipsis"
                ><ScanText /> {{ tr('手写笔迹 ·') }} {{ m.data.ink.strokes.length }} {{ tr('笔') }}</span
              >
              <span class="ellipsis" v-for="a in m.data.attachments">{{ names(a) }}</span>
              <span class="ellipsis" v-for="f in m.data.files">{{ lib.rightsLabel(f) }}</span>
            </div>
            <p>{{ m.body }}</p></template
          >
          <template v-else>
            <div class="row author">
              <Sparkles /><span class="pi-label">Pi</span>
              <small class="ellipsis" :title="m.data.modelName">{{ m.data.modelName }}</small>
              <small class="timestamp">{{ dateTime(m.created) }}</small>
              <button
                v-if="m.body"
                class="icon push"
                :title="tr('复制回复')"
                :aria-label="tr('复制回复')"
                @click="attempt(() => copy(m.body))"
              >
                <Copy />
              </button>
            </div>
            <MarkdownText
              v-if="m.body && (m.id < 0 || m.data.document || !outputs.slot(m).editing)"
              :source="m.body"
              :pending="m.id < 0"
              :sources="m.data.web?.sources"
            />
            <div v-if="m.data.error" class="error">
              {{ tr(m.data.error) }}
              <button v-if="i === messages.length - 1 && !config?.reason" @click="retryLast">
                {{ tr('重试') }}
              </button>
            </div>
            <div
              v-if="
                m.data.requestScope &&
                i === messages.length - 1 &&
                selected &&
                m.receiver === selected.id + ':' + selected.revision
              "
              class="consent"
            >
              <span>{{ selected.provider }} · {{ scopeDetails(m.data.requestScope) }}</span
              ><button class="primary" :disabled="busy" @click="grant(m.data.requestScope)">
                {{ tr('授权并继续') }}
              </button>
            </div>
            <WebSources v-if="m.data.web" :web="m.data.web" />
            <details v-if="m.data.sources?.length">
              <summary>{{ tr('来源 ·') }} {{ m.data.sources.length }}</summary>
              <button class="cite" v-for="h in m.data.sources" @click="jump(h)">
                <span class="ellipsis">{{
                  h.kind === 'task' && !task(h.id)
                    ? tr('任务已移除')
                    : (h.num ? '#' + h.num + ' ' : '') + h.name
                }}</span>
                <span v-if="h.file" class="muted"
                  >v{{ h.fileNumber
                  }}{{
                    h.file.page
                      ? ' · ' + tr('第 {0} 页', h.file.page)
                      : h.file.line
                        ? ' · ' + tr('第 {0} 行', h.file.line)
                        : ''
                  }}{{
                    !lib.entry(h.file.file)
                      ? tr(' · 已移除')
                      : lib.entry(h.file.file)?.trashed
                        ? tr(' · 在回收站')
                        : ''
                  }}</span
                >
                <span v-if="h.kind === 'canvas' && h.snippet" class="muted snippet">{{
                  h.snippet
                }}</span>
                <span v-if="h.taskRead && task(h.id)" class="muted">
                  {{ tr('读取时 ·') }} {{ tr(h.taskRead.status) }} ·
                  {{ h.taskRead.assigneeName ?? tr('未分配') }}
                </span>
              </button>
            </details>
            <Deliverable
              v-if="m.id > 0 && (!m.data.error || m.body || m.data.document || m.data.items)"
              :message="m"
            />
          </template>
        </section>
        <div v-if="progress" class="muted" role="status">{{ progress }}</div>
      </div>
    </div>
    <div v-if="messages.length && config?.reason" class="unavailable row" role="status">
      <div>{{ tr(config.reason) }}</div>
      <button
        v-if="config.manage && !board!.project.archived"
        class="outline push"
        @click="router.push('/' + board!.project.id + '/settings/pi')"
      >
        {{ tr('配置 Pi') }}
      </button>
      <button class="outline" @click="catalog">{{ tr('刷新') }}</button>
    </div>

    <Composer v-if="!config?.reason && (config || error)" ref="composer" :fresh="!!fresh" :full="full" />
    <Dialog v-if="historyOpen" :title="tr('对话历史')" @close="closeHistory">
      <p v-if="historyError" class="error" role="alert">{{ historyError }}</p>
      <div v-for="t in threads" :key="t.id" class="row topic-row" :class="{ current: t.id === thread }">
        <button
          class="shrink title"
          :disabled="busy"
          @click="
            () => {
              choose(t.id)
              closeHistory()
            }
          "
        >
          <span class="ellipsis">{{ t.title }}</span></button
        ><button
          class="icon push"
          :title="tr('删除对话')"
          :aria-label="tr('删除对话')"
          :disabled="busy"
          @click="remove(t.id)"
        >
          <Trash2 />
        </button>
      </div>
      <button
        v-if="!threads.length"
        @click="
          () => {
            choose()
            closeHistory()
          }
        "
      >
        {{ tr('新对话') }}
      </button>
    </Dialog>
  </div>
</template>
<style scoped>
.assistant {
  flex: 1;
  display: flex;
  min-height: 0;
  flex-direction: column;
  container-type: size;
  overflow: hidden;
}
.chat-actions {
  flex: none;
  gap: 2px;
  color: var(--sub);
}
.chat-actions button:not(.icon) {
  font-size: var(--body);
  padding-inline: 8px;
}
.chat-actions button.outline {
  color: var(--ink);
  border-radius: var(--r2);
  padding-inline: var(--s3);
  box-shadow: var(--lift);
  margin-left: var(--s2);
}
.topic {
  font-size: var(--body);
  color: var(--muted-ink);
}
.topic::before {
  content: '/';
  color: var(--sub);
  margin-right: var(--s3);
}
@container (max-width:670px) {
  .topic,
  .chat-actions span {
    display: none;
  }
  .chat-actions button:not(.icon) {
    width: 40px;
    min-height: 40px;
    padding: 0;
    margin: 0;
    box-shadow: none;
    border-color: transparent;
    background: transparent;
  }
}
.assistant.fresh::before {
  content: '';
  flex: 0 1 max(8px, calc(43% - 100px));
}

@media (max-height: 560px) {
  .assistant.fresh::before {
    flex-basis: 12px;
  }
}
.feed {
  overflow-anchor: none;
}
.before {
  text-align: center;
  margin-bottom: var(--s3);
  color: var(--sub);
}
.topic-row {
  border-radius: var(--r2);
  gap: var(--s1);
  margin-block: var(--s1);
}
.topic-row.current {
  background: var(--hover);
}
.topic-row .title {
  flex: 1;
  justify-content: flex-start;
  min-height: var(--menu-item);
  font-weight: var(--regular);
}
.feed {
  overflow: auto;
  overscroll-behavior: contain;
  flex: 1;
  min-height: 0;
  scrollbar-gutter: stable both-edges;
  scrollbar-width: thin;
}
.paper,
.unavailable {
  width: min(760px, calc(100cqi - 32px), 100%);
  margin-inline: auto;
}
.paper {
  padding: var(--s5) var(--s2) var(--s3);
  font-size: var(--reading);
  overflow-wrap: anywhere;
}
.full .paper {
  font-size: 1rem;
}
.feed:has(.blank) {
  display: grid;
  align-items: center;
}
.blank {
  display: grid;
  place-items: center;
  color: var(--sub);
  gap: 12px;
  margin: var(--s4) auto;
}
.blank h2 {
  font-size: var(--title);
  font-weight: 550;
}
.blank button {
  font-size: var(--body);
}
.unavailable {
  margin-block: var(--s3);
  padding: var(--s3) var(--s4);
  background: var(--sidebar);
  border-radius: var(--r2);
  color: var(--sub);
}
.paper > section + section {
  margin-top: var(--s6);
}
.paper > .user + .answer {
  margin-top: var(--s4);
}
.paper > [role='status'] {
  margin-block: var(--s2);
}
.paper .user {
  margin-left: auto;
  max-width: 90%;
  width: fit-content;
}
.user p {
  background: var(--active);
  border-radius: 14px 14px 4px 14px;
  padding: 10px 14px;
  line-height: 1.6;
  white-space: pre-wrap;
}
.author {
  font-weight: 600;
  margin-bottom: var(--s1);
  gap: var(--s2);
}
.author .icon {
  margin-right: -6px;
}
.author small {
  font-variant-numeric: tabular-nums;
}
.pi-label,
.timestamp {
  white-space: nowrap;
  flex: none;
}
.author .ellipsis {
  min-width: 0;
}
.author > svg.lucide {
  width: 18px;
  height: 18px;
  padding: 0;
  border-radius: 8px;
  color: var(--accent);
}
details {
  margin-top: var(--s2);
}
summary {
  width: fit-content;
  padding-block: var(--s1);
  color: var(--sub);
  font-size: var(--body);
  cursor: pointer;
}
summary:hover {
  color: var(--ink);
}
.cite,
.attachments > * {
  display: inline-flex;
  max-width: 100%;
  background: var(--canvas);
  border-radius: 6px;
  margin: 2px;
  padding: 4px 8px;
  min-height: 28px;
  font-size: var(--caption);
}
.cite:has(.muted) {
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  text-align: left;
  overflow-wrap: anywhere;
}
.cite .ellipsis {
  max-width: 100%;
}
.cite .snippet {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  white-space: normal;
}

.attachments {
  display: flex;
  gap: 4px;
  flex-wrap: wrap;
  margin-bottom: 4px;
  justify-content: flex-end;
}
.attachments > span {
  color: var(--muted-ink);
  gap: 6px;
}
.attachments > span svg {
  width: 14px;
  height: 14px;
}
@container (max-width:460px) {
  .paper {
    width: calc(100cqi - 24px);
    padding-inline: 0;
  }
}
.consent {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
  font-size: var(--caption);
  padding: 8px;
}
.consent button {
  white-space: normal;
  overflow-wrap: anywhere;
}
@container (max-width:400px) {
  .consent {
    padding: 8px 4px;
  }
}
</style>
