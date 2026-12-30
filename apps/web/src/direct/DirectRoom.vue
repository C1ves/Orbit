<script setup lang="ts">
import { tr, locale, dateFormatter } from '../i18n'

import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Check,
  LoaderCircle,
  Pencil,
  RefreshCw,
  Undo2,
  X,
} from '@lucide/vue'
import { displayName, messageLength, type DirectMessage, type DirectSummary } from '@orbit/contracts'
import { useProfile } from '../auth/profile'
import { me } from '../auth/session'
import { confirmAction, decision, finishDecision, dateTime, errorMessage, say } from '../shared/feedback'
import PersonMark from '../shared/PersonMark.vue'
import { useConversation } from './conversation'
import { useDirectViewport } from './viewport'

const props = defineProps<{ summary: DirectSummary }>()
defineEmits<{ back: [] }>()
const { openProfile } = useProfile()
const room = useConversation(() => props.summary)
const { items, ready, loaded, hasOlder, hasNewer, loading, saving, error, unread, receiptError } = room
const { frame, list, away, arrived, measure, wheel, onward, consider } = useDirectViewport(room)
const peer = computed(() => props.summary.peer)
const name = computed(() => displayName(peer.value))
const input = ref<HTMLTextAreaElement>()
const draft = room.draft,
  revision = ref('')
const editing = shallowRef<{ id: number; version: number }>()
const note = ref(''),
  retryable = ref(false)
const composing = ref(false)
let prompt: object | undefined

const text = computed({
  get: () => (editing.value ? revision.value : draft.value),
  set: (value: string) => {
    if (editing.value) revision.value = value
    else draft.value = value
    note.value = ''
    retryable.value = false
  },
})
const source = computed(() => items.value.find((message) => message.id === editing.value?.id))
const conflict = computed(() => editing.value && source.value?.version !== editing.value.version)
const sendable = computed(
  () =>
    ready.value &&
    !saving.value &&
    !conflict.value &&
    !!text.value.trim() &&
    text.value.trim().length <= messageLength &&
    (!editing.value || source.value?.body !== text.value.trim()),
)
const dayKey = (date: Date) => date.toDateString()
const clock = dateFormatter({ hour: '2-digit', minute: '2-digit', hour12: false })
const rows = computed(() => {
  const now = new Date(),
    current = dayKey(now)
  const yesterday = dayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1))
  return items.value.map((item, index) => {
    const mine = item.sender === room.owner
    const previous = items.value[index - 1],
      date = new Date(item.created),
      day = dayKey(date)
    const first = !(previous && dayKey(new Date(previous.created)) === day)
    const boundary = item.id === room.firstUnread.value && !item.withdrawn
    const grouped =
      !boundary &&
      !first &&
      !previous.withdrawn &&
      previous.sender === item.sender &&
      date.getTime() - Date.parse(previous.created) < 300000
    const label = !first
      ? ''
      : day === current
        ? tr('今天')
        : day === yesterday
          ? tr('昨天')
          : date.toLocaleDateString(locale.value, {
              year: now.getFullYear() === date.getFullYear() ? undefined : 'numeric',
              month: 'long',
              day: 'numeric',
            })
    return { item, mine, grouped, boundary, label, time: clock.format(date) }
  })
})
function focus() {
  void nextTick(() => input.value?.focus({ preventScroll: true }))
}
watch(loaded, (valid) => {
  if (
    valid &&
    !matchMedia('(pointer:coarse)').matches &&
    (document.activeElement === document.body || document.activeElement?.closest('[data-peer-id]'))
  )
    focus()
})
function resetEdit() {
  editing.value = undefined
  revision.value = ''
  note.value = ''
  retryable.value = false
  focus()
}
watch([error, receiptError], ([problem, failed]) => {
  if ((problem || failed) && editing.value) resetEdit()
})
watch(items, () => {
  if (!editing.value) return
  if (!source.value || source.value.withdrawn) {
    resetEdit()
    note.value = tr('原消息已撤回或不在当前页')
  }
})
function edit(item: DirectMessage) {
  if (!ready.value || saving.value || editing.value || item.withdrawn || item.sender !== room.owner)
    return
  editing.value = { id: item.id, version: item.version }
  text.value = item.body
  focus()
}
async function submit() {
  if (!sendable.value || composing.value) return
  const item = source.value
  note.value = ''
  retryable.value = false
  try {
    const ok = await room.write(editing.value ? 'edit' : 'send', text.value.trim(), item)
    if (!ok) return
    if (item) resetEdit()
    else {
      if (away.value) say(tr('私信已发送'))
    }
    focus()
  } catch (e) {
    note.value = errorMessage(e)
    retryable.value = true
    focus()
  }
}
function key(event: KeyboardEvent) {
  if (composing.value || event.isComposing || event.keyCode === 229) return
  if (event.key === 'Escape' && editing.value && !saving.value) {
    event.preventDefault()
    resetEdit()
  } else if (event.key === 'Enter' && !event.shiftKey && !event.altKey) {
    event.preventDefault()
    if (!event.repeat) void submit()
  }
}
async function withdraw(item: DirectMessage) {
  if (!ready.value || saving.value || prompt || item.withdrawn || item.sender !== room.owner) return
  const confirmed = confirmAction({
    title: tr('撤回这条私信？'),
    action: tr('确认撤回'),
    tone: 'danger',
    description: tr('撤回后，双方只能看到撤回提示。'),
  })
  prompt = decision.value
  const accepted = await confirmed
  prompt = undefined
  if (!accepted || !ready.value) return
  const current = items.value.find((message) => message.id === item.id)
  if (current?.withdrawn || !current) return
  if (current.version !== item.version) {
    note.value = tr('消息已更新，请重新确认')
    return
  }
  note.value = ''
  try {
    await room.write('withdraw', '', item)
    focus()
  } catch (e) {
    note.value = errorMessage(e)
  }
}
onBeforeUnmount(() => {
  if (prompt && decision.value === prompt) finishDecision()
  revision.value = note.value = ''
})
</script>

<template>
  <section class="direct-room" :aria-label="tr('与 {0} 的私信', name)">
    <header class="direct-head">
      <button class="icon return" :aria-label="tr('返回私信列表')" @click="$emit('back')">
        <ArrowLeft />
      </button>
      <button
        class="dm-profile"
        :aria-label="tr('查看 ') + name + tr(' 的资料')"
        @click="openProfile(peer.id)"
      >
        <PersonMark :id="peer.id" :record="peer" />
        <span
          ><strong class="ellipsis" :title="name">{{ name }}</strong>
          <span class="ellipsis" :title="'@' + peer.name">@{{ peer.name }}</span>
        </span>
      </button>
    </header>
    <div class="direct-history">
      <div
        ref="frame"
        class="dm-viewport"
        tabindex="0"
        role="region"
        :aria-label="tr('私信记录')"
        @scroll.passive="measure"
        @wheel.passive="wheel"
      >
        <div class="dm-column" :class="{ checking: !ready }">
          <button v-if="hasOlder" class="history-page" :disabled="!!loading" @click="room.older">
            <LoaderCircle v-if="loading === 'older'" class="spinner" />{{ tr('加载更早的消息') }}
          </button>
          <ol ref="list" class="dm-items">
            <li
              v-for="{ item, mine, grouped, boundary, label, time } of rows"
              :key="item.id"
              :data-direct-id="item.id"
              :class="{ mine, grouped, entering: arrived === item.id }"
            >
              <div v-if="label" class="date-label">{{ label }}</div>
              <div v-if="boundary" class="read-line">{{ tr('以下是未读消息') }}</div>
              <div v-if="item.withdrawn" class="dm-withdrawn">
                {{ mine ? tr('你') : tr('对方') }}{{ tr('撤回了一条消息') }}
                <time :datetime="item.created" :title="dateTime(item.created)">{{ time }}</time>
              </div>
              <article v-else class="dm-entry" :aria-label="(mine ? tr('我') : name) + ' ' + time">
                <button
                  v-if="!grouped"
                  class="dm-avatar"
                  :aria-label="mine ? tr('查看我的资料') : tr('查看 ') + name + tr(' 的资料')"
                  @click="openProfile(item.sender)"
                >
                  <PersonMark :id="item.sender" :record="mine ? me?.user : peer" />
                </button>
                <div class="bubble" :class="{ picked: editing?.id === item.id }">
                  <p dir="auto">{{ item.body }}</p>
                  <span class="bubble-meta">
                    <span v-if="item.edited" :title="dateTime(item.edited)">{{ tr('已编辑') }}</span>
                    <time :datetime="item.created" :title="dateTime(item.created)">{{ time }}</time>
                  </span>
                </div>
                <div v-if="mine && !editing" class="entry-actions">
                  <button
                    class="icon"
                    :disabled="saving"
                    :aria-label="tr('编辑')"
                    :title="tr('编辑')"
                    @click="edit(item)"
                  >
                    <Pencil />
                  </button>
                  <button
                    class="icon"
                    :disabled="saving"
                    :aria-label="tr('撤回')"
                    :title="tr('撤回')"
                    @click="withdraw(item)"
                  >
                    <Undo2 />
                  </button>
                </div>
              </article>
            </li>
          </ol>
          <button v-if="hasNewer" class="history-page" :disabled="!!loading" @click="room.newer">
            <LoaderCircle v-if="loading === 'newer'" class="spinner" />{{ tr('加载较新的消息') }}
          </button>
        </div>
      </div>
      <div v-if="!error && !ready" class="dm-hint" role="status">
        <LoaderCircle class="spinner" />{{ tr('正在同步私信') }}
      </div>
      <div v-else-if="!error && ready && !items.length" class="dm-hint greeting">
        <PersonMark :id="peer.id" :record="peer" />
        <strong>{{ tr('和 {0} 打个招呼', name) }}</strong>
      </div>
      <button v-if="away && !error" class="dm-onward" :disabled="!!loading" @click="onward">
        <ArrowDown />{{ unread ? tr('查看未读消息') : tr('回到最新') }}
      </button>
      <div v-if="error" class="dm-failure" role="alert" :class="{ fatal: !ready }">
        <span>{{ error }}</span><button class="text" @click="room.retry">
          <RefreshCw />{{ tr('重试') }}
        </button>
      </div>
    </div>

    <form class="dm-compose" :class="{ checking: editing && !ready }" @submit.prevent="submit">
      <div v-if="receiptError && ready" class="dm-notice" role="status">
        {{ tr('已读状态未同步')
        }}<button type="button" class="text" @click="consider">{{ tr('重试') }}</button>
      </div>
      <div v-if="note || conflict" class="dm-notice warning" role="alert">
        <span>{{ conflict ? tr('这条私信已在别处编辑，请取消编辑后重新核对。') : note }}</span>
        <button
          v-if="retryable && !conflict"
          type="button"
          class="text"
          :disabled="!sendable"
          @click="submit"
        >
          {{ tr('重试') }}
        </button>
      </div>
      <div class="dm-editor" :class="{ editing }">
        <div v-if="editing" class="dm-editbar">
          <Pencil />{{ tr('正在编辑私信') }}
          <button
            type="button"
            class="icon"
            :aria-label="tr('取消编辑')"
            :disabled="saving"
            @click="resetEdit"
          >
            <X />
          </button>
        </div>
        <div class="dm-field">
          <textarea
            ref="input"
            v-model="text"
            :aria-label="tr('私信内容')"
            :placeholder="tr('写私信…')"
            rows="1"
            autocomplete="off"
            :disabled="!loaded"
            :readonly="saving"
            @keydown="key"
            @compositionstart="composing = true"
            @compositionend="composing = false"
          />
          <button
            type="submit"
            class="primary deliver"
            :aria-label="editing ? tr('保存修改') : tr('发送')"
            :title="editing ? tr('保存修改') : tr('发送')"
            :disabled="!sendable || composing"
          >
            <LoaderCircle v-if="saving" class="spinner" /><Check v-else-if="editing" /><ArrowUp v-else />
          </button>
        </div>
      </div>
      <div class="dm-help">
        <span
          v-if="text.length >= messageLength - 300"
          :class="{ warning: text.trim().length > messageLength }"
          >{{ text.trim().length }} / {{ messageLength }}</span
        >
        <span class="keys"
          >Enter {{ editing ? tr('保存') : tr('发送') }}{{ tr('，Shift + Enter 换行') }}</span
        >
      </div>
    </form>
  </section>
</template>

<style scoped src="./room.css"></style>
