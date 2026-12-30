<script setup lang="ts">
import { tr, locale, dateFormatter } from '../i18n'

import { ref, computed, watch, onBeforeUnmount } from 'vue'
import { useRouter } from 'vue-router'
import { directUnread } from '../direct/direct'
import { friendCount } from '../friends/friends'
import {
  AtSign,
  Bell,
  CheckCheck,
  CloudOff,
  RotateCw,
  Eye,
  EyeOff,
  MessageCircle,
  UsersRound,
  ChevronRight,
} from '@lucide/vue'
import type { SpaceMentions, SpaceNotice, SpaceSummary } from '@orbit/contracts'
import Dialog from '../shared/Dialog.vue'
import { InboxIcon } from '../shared/productIcons'
import ProjectMark from '../shared/ProjectMark.vue'
import ProjectName, { duplicateProjectNames } from '../projects/ProjectName.vue'
import { api } from '../shared/api'
import { dateTime } from '../shared/feedback'
import { press } from '../shared/press'
import { excerptText } from './preview'
import { hiddenPreviews, togglePreviews } from './previewPrivacy'
import { desktop } from '../desktop/status'
import {
  notificationSupported,
  notificationsEnabled,
  setNotificationsEnabled,
} from '../desktop/notifications'
import {
  summaries,
  messagesOnline,
  inboxReady,
  inboxBusy,
  inboxError,
  unreadTotal,
  mentionTotal,
  refreshInbox,
  roomKey,
  inboxFilter,
} from './inbox'

const props = defineProps<{ inline?: boolean }>()
const filter = props.inline ? ref<'all' | 'unread' | 'mentions'>('all') : inboxFilter
const emit = defineEmits<{ close: [] }>()
const router = useRouter()
function personal(tab: 'direct' | 'friends') {
  emit('close')
  void router.push({ name: 'home', query: { tab } })
}
const filters = computed(
  () =>
    [
      { key: 'all', label: tr('全部会话'), count: 0 },
      { key: 'unread', label: tr('未读'), count: unreadTotal.value },
      { key: 'mentions', label: tr('提到我'), count: mentionTotal.value },
    ] as const,
)
const notices = ref<SpaceNotice[]>([])
const loading = ref(false),
  failed = ref(false),
  more = ref(false),
  switching = ref(false)
const list = ref<HTMLElement>()
const rooms = computed(() => summaries.value.map((room) => ({ ...room, id: room.project })))
const duplicates = computed(() => duplicateProjectNames(rooms.value))
const visible = computed(() => {
  if (filter.value === 'mentions') {
    const map = new Map(rooms.value.map((room) => [room.id, room]))
    return notices.value.flatMap((m) => {
      const room = map.get(m.project)
      return room
        ? [
            {
              key: 'm' + m.id,
              room,
              excerpt: m,
              unread: Number(m.id > room.readThrough),
              tagged: false,
              anchor: m.id,
            },
          ]
        : []
    })
  }
  return rooms.value
    .filter((s) => filter.value === 'all' || s.unread)
    .map((s) => ({
      key: s.publicId,
      room: s,
      excerpt: s.last,
      unread: s.unread,
      tagged: !!s.last && s.latestMention === s.last.id,
      anchor: 0,
    }))
})
const clock = dateFormatter({ hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
const day = dateFormatter({ month: 'numeric', day: 'numeric' })
function stamp(time: string) {
  const at = new Date(time),
    now = new Date()
  if (at.toDateString() === now.toDateString()) return clock.format(at)
  now.setDate(now.getDate() - 1)
  if (at.toDateString() === now.toDateString()) return tr('昨天')
  return at.getFullYear() === new Date().getFullYear()
    ? day.format(at)
    : at.toLocaleDateString(locale.value)
}
function visit(room: SpaceSummary, id: number) {
  if (!messagesOnline.value || !rooms.value.some((s) => roomKey(s) === roomKey(room))) return
  emit('close')
  void router.push({
    path: '/' + room.project + '/discussion',
    query: id ? { message: String(id) } : {},
  })
}
async function toggleNotifications() {
  switching.value = true
  try {
    await setNotificationsEnabled(!notificationsEnabled.value)
  } finally {
    switching.value = false
  }
}
let request: AbortController | undefined
async function fetchMentions(append = false) {
  if (!inboxReady.value || !messagesOnline.value || filter.value !== 'mentions') return
  request?.abort()
  const job = new AbortController()
  request = job
  loading.value = true
  failed.value = false
  const before = append ? notices.value.at(-1)?.id : undefined
  try {
    const result = await api<SpaceMentions>(
      '/messages/mentions' + (before ? '?before=' + before : ''),
      undefined,
      'GET',
      job.signal,
    )
    if (request !== job) return
    notices.value = before ? [...notices.value, ...result.items] : result.items
    more.value = result.more
  } catch {
    if (request === job) {
      failed.value = true
      notices.value = []
    }
  } finally {
    if (request === job) loading.value = false
  }
}
const versions = computed(() => rooms.value.map((s) => roomKey(s) + ':' + s.revision).join('|'))
watch(
  [filter, versions, inboxReady],
  ([key], previous) => {
    request?.abort()
    request = undefined
    if (!inboxReady.value || previous[0] !== key) {
      notices.value = []
      more.value = failed.value = loading.value = false
    }
    if (previous[0] !== key && list.value) list.value.scrollTop = 0
    if (key === 'mentions') void fetchMentions()
  },
  { immediate: true, flush: 'sync' },
)
onBeforeUnmount(() => request?.abort())
</script>
<template>
  <component
    :is="inline ? 'section' : Dialog"
    :class="inline ? 'project-inbox' : 'inbox-window'"
    :title="inline ? undefined : tr('消息中心')"
    @close="emit('close')"
    @click.capture="!inline && press($event)"
  >
    <div v-if="inline" class="inbox-heading row">
      <h1>{{ tr('项目消息') }}</h1>
      <button
        class="icon push"
        v-if="rooms.length"
        :aria-label="hiddenPreviews ? tr('显示消息预览') : tr('隐藏消息预览')"
        :title="hiddenPreviews ? tr('显示消息预览') : tr('隐藏消息预览')"
        :aria-pressed="hiddenPreviews"
        @click="togglePreviews"
      >
        <EyeOff v-if="hiddenPreviews" /><Eye v-else />
      </button>
    </div>
    <div v-else-if="messagesOnline" class="personal-links">
      <button @click="personal('direct')" :aria-label="tr('好友对话')">
        <MessageCircle />{{ tr('好友对话')
        }}<span class="inbox-unread" v-if="directUnread">{{
          directUnread > 99 ? '99+' : directUnread
        }}</span>
        <ChevronRight v-else />
      </button>
      <button @click="personal('friends')" :aria-label="tr('好友')">
        <UsersRound />{{ friendCount ? tr('好友申请') : tr('好友')
        }}<span class="inbox-unread" v-if="friendCount">{{
          friendCount > 99 ? '99+' : friendCount
        }}</span>
        <ChevronRight v-else />
      </button>
    </div>
    <div
      class="inbox-filters"
      role="group"
      :aria-label="tr('会话筛选')"
      :style="{ '--tab': filters.findIndex((f) => f.key === filter) }"
    >
      <button
        v-for="f in filters"
        :key="f.key"
        :aria-label="f.label"
        :aria-pressed="filter === f.key"
        @click="filter = f.key"
      >
        {{ f.label }}<span v-if="f.count">{{ f.count > 99 ? '99+' : f.count }}</span>
      </button>
    </div>
    <div class="inbox-list" ref="list" :aria-busy="inboxBusy || loading">
      <div v-if="!messagesOnline" role="status" class="inbox-blank">
        <CloudOff />{{ tr('联网后查看项目消息') }}
      </div>
      <div v-else-if="inboxError || failed" role="status" class="inbox-blank">
        <InboxIcon />{{ inboxError || tr('暂时无法加载提到我的消息') }}
        <button class="outline" @click="inboxError ? refreshInbox() : fetchMentions()">
          <RotateCw />{{ tr('重试') }}
        </button>
      </div>
      <div v-else-if="!inboxReady || (!visible.length && loading)" role="status" class="inbox-blank">
        {{ tr('正在同步…') }}
      </div>
      <div v-else-if="!visible.length" role="status" class="inbox-blank">
        <template v-if="filter === 'unread'"><CheckCheck />{{ tr('所有消息都已读') }}</template>
        <template v-else-if="filter === 'mentions'"><AtSign />{{ tr('还没有人提到你') }}</template>
        <template v-else><InboxIcon />{{ tr('创建或加入项目后，在这里查看会话') }}</template>
      </div>
      <template v-else>
        <button
          v-for="{ key, room, excerpt, unread, tagged, anchor } in visible"
          :key="key"
          class="inbox-item"
          :class="{ unread }"
          :data-project="room.id"
          :aria-description="!anchor && room.mentions ? room.mentions + tr(' 条提到我') : undefined"
          :data-mention="anchor || undefined"
          @click="visit(room, anchor)"
        >
          <ProjectMark :project="room" />
          <span class="inbox-subject">
            <ProjectName :project="room" compact :title="room.name" />
            <small v-if="duplicates.has(room.name)">#{{ room.id }}</small>
            <small v-if="room.archived">{{ tr('已归档') }}</small>
            <time v-if="excerpt" :datetime="excerpt.created" :title="dateTime(excerpt.created)">{{
              stamp(excerpt.created)
            }}</time>
          </span>
          <span class="inbox-preview">
            <span v-if="tagged" class="inbox-at">{{ tr('@我') }}</span>
            <span v-if="excerpt && hiddenPreviews" class="ellipsis">{{
              tagged || anchor ? tr('在项目交流中提到了你') : tr('打开项目交流')
            }}</span>
            <bdi v-else-if="excerpt" class="ellipsis"
              >{{ excerpt.author }} · {{ excerptText(excerpt.body, tagged) }}</bdi
            >
            <span v-else class="ellipsis">{{ tr('还没有消息') }}</span>
            <span
              v-if="unread"
              class="inbox-unread"
              :class="{ dot: anchor }"
              :aria-label="unread + tr(' 条未读')"
              >{{ anchor ? '' : unread > 99 ? '99+' : unread }}</span
            >
          </span>
        </button>
        <button
          v-if="filter === 'mentions' && more"
          class="text more-mentions"
          :disabled="loading"
          @click="fetchMentions(true)"
        >
          {{ loading ? tr('正在同步…') : tr('更早的提醒') }}
        </button>
      </template>
    </div>
    <div v-if="desktop" class="notification-pref row">
      <Bell /><span>{{ tr('Windows 系统通知') }}</span>
      <button
        type="button"
        class="push"
        role="switch"
        :aria-label="tr('Windows 系统通知')"
        :aria-checked="notificationsEnabled"
        :disabled="!notificationSupported || switching"
        @click="toggleNotifications"
      >
        <span v-if="!notificationSupported">{{ tr('当前不可用') }}</span><i aria-hidden="true"></i>
      </button>
    </div>
  </component>
</template>

<style>
.project-inbox {
  width: min(100%, 54rem);
  margin-inline: auto;
  --inset: 0px;
}
.project-inbox .inbox-heading {
  margin-bottom: var(--s5);
}
.project-inbox .inbox-list {
  height: auto;
  overflow: visible;
  margin-inline: 0;
  padding-inline: 0;
}
.project-inbox .inbox-blank {
  min-height: 14rem;
}
.project-inbox .inbox-item {
  padding: var(--s4) var(--s2);
  gap: 4px var(--s4);
}
.project-inbox .inbox-filters button {
  font-size: var(--body);
}
.personal-links {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--s2);
  margin: var(--s1) var(--inset) var(--s3);
}
.personal-links button {
  color: var(--muted-ink);
  font-size: var(--caption);
  justify-content: flex-start;
  padding: var(--s2);
  min-width: 0;
  background: var(--canvas);
  border-radius: var(--r2);
}
.personal-links button svg {
  width: 16px;
  height: 16px;
  color: var(--accent);
}
.personal-links button svg:last-child {
  margin-left: auto;
  color: var(--sub);
  width: 14px;
  height: 14px;
}
.personal-links button:hover {
  color: var(--accent);
  background: var(--soft);
}
@media (max-width: 430px) {
  .personal-links button {
    gap: var(--s1);
    font-size: var(--tiny);
    padding: 4px;
  }
  .personal-links button svg:last-child {
    display: none;
  }
  .personal-links button:has(.inbox-unread) svg {
    display: none;
  }
}
.inbox-window {
  width: 33rem;
  overflow: hidden;
  --inset: clamp(14px, 4vw, 24px);
}
.inbox-window .modal {
  display: flex;
  flex-direction: column;
  padding: 0;
  max-height: calc(90dvh - 2px);
}
.inbox-window .modal header {
  margin: var(--s4) var(--inset) var(--s2);
}
.inbox-filters {
  position: relative;
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  margin: 0 var(--inset);
  border-bottom: 1px solid var(--line);
}
.inbox-filters::after {
  content: '';
  position: absolute;
  bottom: -1px;
  left: 0;
  width: 33.33333%;
  height: 2px;
  border-radius: var(--pill);
  background: var(--accent);
  translate: calc(100% * var(--tab)) 0;
  transition: translate var(--settle) var(--ease);
}
.inbox-filters button {
  gap: var(--s1);
  color: var(--sub);
  font-size: var(--caption);
  padding: 6px 0 10px;
  min-width: 0;
}
.inbox-filters button[aria-pressed='true'] {
  color: var(--accent);
  font-weight: var(--strong);
}
.inbox-filters button span {
  font-size: var(--tiny);
  font-variant-numeric: tabular-nums;
}
.inbox-list {
  overflow: auto;
  overscroll-behavior: contain;
  height: min(47dvh, 24rem);
  padding: var(--s2) calc(var(--inset) - 10px) var(--s3);
  scrollbar-width: thin;
}
.inbox-item {
  width: 100%;
  justify-content: stretch;
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  text-align: left;
  gap: 3px var(--s3);
  padding: var(--s3) 10px;
  border-radius: var(--r2);
}
.inbox-item .project-mark {
  grid-row: 1/3;
  width: 2.25rem;
  height: 2.25rem;
  transition: scale var(--settle) var(--spring);
}
.inbox-item:enabled:hover .project-mark {
  scale: 1.08;
}
.inbox-item:enabled:active .project-mark {
  scale: 0.94;
}
.inbox-subject,
.inbox-preview {
  display: flex;
  align-items: center;
  min-width: 0;
  gap: 6px;
}
.inbox-subject .project-line.compact-name .project-name {
  font-weight: var(--medium);
}
.inbox-item.unread .project-line.compact-name .project-name {
  font-weight: var(--strong);
}
.inbox-subject time,
.inbox-subject small {
  color: var(--sub);
  font-size: var(--tiny);
  font-weight: var(--regular);
  font-variant-numeric: tabular-nums;
}
.inbox-subject time {
  margin-left: auto;
}
.inbox-preview {
  font-size: var(--caption);
  color: var(--sub);
  font-weight: var(--regular);
}
.inbox-unread {
  margin-left: auto;
  min-width: 1.55em;
  padding-inline: 5px;
  line-height: 1.55;
  background: var(--primary);
  color: white;
  border-radius: var(--pill);
  text-align: center;
  font-weight: var(--medium);
  font-size: var(--tiny);
  font-variant-numeric: tabular-nums;
}
.inbox-unread.dot {
  width: 8px;
  height: 8px;
  min-width: 8px;
  padding: 0;
}
.inbox-at {
  color: var(--accent);
  font-weight: var(--medium);
}
.inbox-blank {
  height: 100%;
  min-height: 6rem;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--s3);
  text-align: center;
  white-space: normal;
  color: var(--sub);
  font-size: var(--body);
}
.inbox-blank > svg {
  width: 2em;
  height: 2em;
  color: var(--accent);
}
.more-mentions {
  width: 100%;
}
.notification-pref {
  font-size: var(--caption);
  color: var(--sub);
  padding: var(--s2) var(--inset);
  border-top: 1px solid var(--line);
}
.notification-pref button {
  padding: 0 5px;
  min-width: 42px;
  color: var(--sub);
  font-size: var(--tiny);
}
.notification-pref i {
  display: block;
  width: 32px;
  padding: 3px;
  border-radius: var(--pill);
  background: var(--focus-ink);
  transition: background-color var(--normal);
}
.notification-pref i:after {
  display: block;
  content: '';
  background: white;
  border-radius: 50%;
  width: 14px;
  height: 14px;
  transition: translate var(--settle) var(--spring);
}
.notification-pref [aria-checked='true'] i {
  background: var(--primary);
}
.notification-pref [aria-checked='true'] i:after {
  translate: 12px 0;
}
@media (max-width: 380px) {
  .inbox-filters button {
    font-size: var(--tiny);
  }
  .inbox-item {
    gap: 2px var(--s2);
  }
  .inbox-item .project-mark {
    width: 1.75rem;
    height: 1.75rem;
  }
}
</style>
