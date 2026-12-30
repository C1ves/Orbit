<script setup lang="ts">
import { tr, locale, dateFormatter } from '../i18n'

import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { ArrowDown, CloudOff, LoaderCircle, Paperclip, RefreshCw } from '@lucide/vue'
import type { SpaceMessage } from '@orbit/contracts'
import { archived } from '../projects/data'
import { useLibrary } from '../files/library'
import { attempt, confirmAction, say } from '../shared/feedback'
import { press } from '../shared/press'
import { DiscussionIcon } from '../shared/productIcons'
import ComposerBox from './ComposerBox.vue'
import ThreadItem from './ThreadItem.vue'
import { useThreadViewport } from './ThreadViewport'
import { useRoomMessages } from './room'
import { messagesOnline } from './inbox'

const room = useRoomMessages()
const {
  items,
  ready,
  loading,
  olderBusy,
  newerBusy,
  hasOlder,
  hasNewer,
  error,
  unread,
  readThrough,
  firstUnread,
  loadOlder,
  loadNewer,
  jump,
  latest,
  retry,
  send,
  edit,
  withdraw,
} = room
const { frame, list, highlighted, arrivals, away, scroll, wheel } = useThreadViewport(room)
const { discussionReady } = useLibrary()
watch(ready, (verified) => (discussionReady.value = verified), { immediate: true, flush: 'sync' })
onBeforeUnmount(() => (discussionReady.value = false))
const composer = ref<InstanceType<typeof ComposerBox>>()
const dragging = ref(false)
const withdrawing = ref(0)

const dayKey = (d: Date) => d.getFullYear() + '-' + d.getMonth() + '-' + d.getDate()
const today = ref(dayKey(new Date()))
const midnight = window.setInterval(() => (today.value = dayKey(new Date())), 60_000)
onBeforeUnmount(() => window.clearInterval(midnight))
const clock = dateFormatter({ hour: '2-digit', minute: '2-digit', hour12: false })
const rows = computed(() => {
  const now = new Date()
  const yesterday = dayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1))
  let previous: SpaceMessage | undefined,
    lastDay = '',
    lastTime = 0
  return items.value.map((item) => {
    const date = new Date(item.created),
      day = dayKey(date),
      time = date.getTime()
    const unread = item.id === firstUnread.value && !item.withdrawn
    const grouped =
      !!previous &&
      !previous.withdrawn &&
      previous.author.id === item.author.id &&
      lastDay === day &&
      time - lastTime < 5 * 60_000 &&
      !unread
    let label = ''
    if (day !== lastDay) {
      const year = date.getFullYear() === now.getFullYear() ? undefined : 'numeric'
      label =
        day === today.value
          ? tr('今天')
          : day === yesterday
            ? tr('昨天')
            : date.toLocaleDateString(locale.value, { year, month: 'short', day: 'numeric' })
    }
    previous = item
    lastDay = day
    lastTime = time
    return { item, label, grouped, unread, time: clock.format(date) }
  })
})
const busy = computed(() => !!withdrawing.value || !!composer.value?.busy)
function compose(item: SpaceMessage, action: 'edit' | 'reply') {
  composer.value?.start(item, action)
}
async function remove(item: SpaceMessage) {
  if (busy.value || !ready.value || archived.value) return
  const confirmed = await confirmAction({
    title: tr('撤回这条消息？'),
    action: tr('确认撤回'),
    tone: 'danger',
    description: tr('项目成员将只能看到撤回提示。已经上传的文件和创建的任务会保留。'),
  })
  if (!confirmed || !ready.value || archived.value) return
  const current = items.value.find((message) => message.id === item.id)
  if (!current || current.withdrawn) return
  if (current.version !== item.version) return say(tr('消息已在别处修改，请重新确认'))
  withdrawing.value = item.id
  try {
    await attempt(() => withdraw(item))
  } finally {
    withdrawing.value = 0
  }
}
function over(event: DragEvent) {
  const data = event.dataTransfer
  if (!data?.types.includes('Files')) return
  event.preventDefault()
  dragging.value = ready.value && !archived.value && !busy.value
  data.dropEffect = dragging.value ? 'copy' : 'none'
}
function leave(event: DragEvent) {
  if (!(
    event.relatedTarget instanceof Node && (event.currentTarget as Node).contains(event.relatedTarget)
  ))
    dragging.value = false
}
function drop(event: DragEvent) {
  const files = event.dataTransfer?.files
  if (files?.length && dragging.value) composer.value?.upload(Array.from(files))
  dragging.value = false
}
</script>

<template>
  <main
    class="discussion-room"
    :aria-label="tr('综合聊天室')"
    @click.capture="press"
    @dragover="over"
    @dragleave="leave"
    @drop.prevent="drop"
  >
    <div class="stream">
      <div
        ref="frame"
        class="thread-history scrolling"
        :aria-label="tr('消息记录')"
        role="region"
        tabindex="0"
        @scroll.passive="scroll"
        @wheel.passive="wheel"
      >
        <div v-if="!ready || !items.length" class="placeholder" role="status">
          <template v-if="!messagesOnline">
            <CloudOff />
            <h2>{{ tr('当前离线') }}</h2>
            <p>{{ tr('重新连接后即可查看项目消息。') }}</p>
          </template>
          <template v-else-if="error">
            <p>{{ error }}</p>
            <button class="outline" @click="retry"><RefreshCw />{{ tr('重新加载') }}</button>
          </template>
          <template v-else-if="!ready">
            <LoaderCircle class="spinner" />
            <p>{{ tr('正在连接项目交流…') }}</p>
          </template>
          <template v-else>
            <DiscussionIcon />
            <h2>{{ archived ? tr('还没有消息') : tr('和项目成员聊一聊') }}</h2>
            <p v-if="!archived">{{ tr('可以提及成员，也可以分享文档、任务和文件。') }}</p>
          </template>
        </div>
        <div v-else class="column records">
          <div v-if="hasOlder" class="load">
            <button :disabled="olderBusy || loading" @click="loadOlder">
              <LoaderCircle v-if="olderBusy" class="spinner" />{{ tr('加载更早消息') }}
            </button>
          </div>
          <ol ref="list">
            <li
              v-for="{ item, label, grouped, unread, time } in rows"
              :key="item.id"
              :data-message-id="item.id"
              :class="{ highlighted: highlighted === item.id, entering: arrivals.has(item.id) }"
            >
              <div
                v-if="label || unread"
                class="divider"
                :class="{ unread: unread && item.id > readThrough }"
                role="separator"
              >
                <span v-if="label">{{ label }}</span>
                <span v-if="unread && item.id > readThrough">{{ tr('以下为未读消息') }}</span>
                <span v-else-if="unread && item.id !== items[0].id">{{ tr('上次读到这里') }}</span>
              </div>
              <ThreadItem
                :item="item"
                :grouped="grouped"
                :time="time"
                :busy="busy"
                @jump="jump"
                @compose="compose"
                @withdraw="remove"
              />
            </li>
          </ol>
          <div v-if="hasNewer" class="load">
            <button :disabled="newerBusy || loading" @click="loadNewer">
              <LoaderCircle v-if="newerBusy" class="spinner" />{{ tr('加载后续消息') }}
            </button>
          </div>
        </div>
      </div>
      <Transition name="nudge">
        <div v-if="ready && items.length && (away || loading || error)" class="thread-jump">
          <button v-if="error" class="back" @click="retry">
            <RefreshCw /><span class="ellipsis">{{ error }}{{ tr('，重试') }}</span>
          </button>
          <span v-else-if="loading" class="back" role="status"
            ><LoaderCircle class="spinner" />{{ tr('正在定位…') }}</span
          >
          <button v-else class="back" @click="latest">
            <ArrowDown />{{ unread ? unread + tr(' 条新消息') : tr('回到最新') }}
          </button>
        </div>
      </Transition>
    </div>
    <div class="column compose-area">
      <p v-if="archived" class="readonly">{{ tr('项目已归档，仅可查看消息') }}</p>
      <ComposerBox
        v-else
        ref="composer"
        :items="items"
        :online="ready"
        :send="send"
        :edit="edit"
        @jump="jump"
      />
    </div>
    <Transition name="nudge">
      <div v-if="dragging && ready" class="drop-target">
        <Paperclip />{{ tr('上传到共享文件并引用') }}
      </div>
    </Transition>
  </main>
</template>

<style scoped>
.discussion-room {
  --inset: clamp(var(--s4), 4cqi, var(--s10));
  --measure: 920px;
  position: relative;
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
}
.stream {
  position: relative;
  flex: 1;
  min-height: 0;
}
.thread-history {
  height: 100%;
  overflow: auto;
  scroll-padding-block: var(--s2) var(--s12);
  overflow-anchor: none;
  overscroll-behavior: contain;
  scrollbar-width: thin;
}
.thread-history:focus-visible {
  outline-offset: -3px;
}
.column {
  width: min(calc(100% - 2 * var(--inset)), var(--measure));
  margin-inline: auto;
}
.records {
  padding-block: var(--s1) var(--s4);
}
.load {
  display: flex;
  justify-content: center;
  padding-block: var(--s1);
}
.load:last-child {
  padding-bottom: var(--s12);
}
.load button {
  font-size: var(--caption);
  color: var(--sub);
}
ol {
  margin: 0;
  padding: 0;
  list-style: none;
}
li {
  border-radius: var(--r2);
  transition: background-color var(--settle) var(--ease);
}
.highlighted {
  background: var(--soft);
}
.divider {
  margin: 0 var(--s2);
  display: flex;
  align-items: center;
  gap: var(--s3);
  padding-block: var(--s4) var(--s3);
  color: var(--sub);
  font-size: var(--tiny);
  font-weight: var(--medium);
}
.divider::before,
.divider::after {
  content: '';
  flex: 1;
  height: 1px;
  background: var(--line);
}
.divider.unread {
  color: var(--accent);
}
.divider.unread::before,
.divider.unread::after {
  background: color-mix(in srgb, var(--accent) 30%, transparent);
}
.compose-area {
  padding: var(--s2) 0 calc(var(--s5) + env(safe-area-inset-bottom));
  z-index: 1;
  background: var(--surface);
}
.readonly {
  padding: var(--s3);
  text-align: center;
  font-size: var(--body);
  color: var(--sub);
}
.placeholder,
.drop-target {
  display: flex;
  align-items: center;
  justify-content: center;
  flex-direction: column;
  min-height: 100%;
  padding: var(--s6);
  text-align: center;
  gap: var(--s2);
  color: var(--sub);
  font-size: var(--body);
  line-height: 1.65;
}
.placeholder h2 {
  color: var(--ink);
  font-size: var(--title);
  font-weight: 600;
}
.placeholder > svg:not(.spinner),
.drop-target svg {
  color: var(--accent);
  width: 38px;
  height: 38px;
  stroke-width: 1.4;
  margin-bottom: var(--s2);
}
.placeholder .glyph-discussion {
  --wash: 8%;
  animation: arrive var(--settle) var(--ease);
}
.placeholder :deep(.glyph-discussion .glyph-detail) {
  animation: lines var(--settle) var(--ease) var(--fast) backwards;
}
@keyframes lines {
  from {
    transform: translateX(-1.5px);
    opacity: 0;
  }
}
.thread-jump {
  position: absolute;
  bottom: var(--s2);
  inset-inline: var(--inset) max(var(--inset), calc((100% - var(--measure)) / 2));
  display: flex;
  justify-content: flex-end;
  pointer-events: none;
}
.back {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 36px;
  padding: 6px var(--s4);
  pointer-events: auto;
  border-radius: var(--pill);
  color: var(--accent);
  background: var(--surface);
  border: 1px solid var(--line);
  box-shadow: var(--lift);
  font-size: var(--caption);
  min-width: 0;
}
.drop-target {
  min-height: auto;
  position: absolute;
  inset: var(--s3);
  z-index: 2;
  background: color-mix(in srgb, var(--surface) 92%, transparent);
  color: var(--ink);
  border: 2px dashed var(--accent);
  border-radius: var(--r3);
  pointer-events: none;
}
.nudge-enter-active,
.nudge-leave-active {
  transition:
    transform var(--normal) var(--ease),
    opacity var(--normal);
}
.nudge-enter-from,
.nudge-leave-to {
  opacity: 0;
  transform: translateY(6px);
}
.entering {
  animation: arrive var(--settle) var(--ease);
}
@keyframes arrive {
  from {
    opacity: 0.24;
    transform: translateY(8px);
  }
}
@container (max-width:520px) {
  .discussion-room {
    --inset: var(--s2);
  }
  .compose-area {
    padding-bottom: calc(var(--s2) + env(safe-area-inset-bottom));
  }
  .placeholder {
    padding: var(--s4);
  }
}
@media (max-height: 540px) {
  .compose-area {
    padding-block: var(--s1);
  }
}
/* The shared queue defaults to the bottom right, where it would cover Send. */
:global(.shell:has(.discussion-room) > .file-transfers) {
  top: calc(var(--bar) + var(--s2));
  bottom: auto;
}
</style>
