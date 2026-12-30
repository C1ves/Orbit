<script setup lang="ts">
import { tr } from '../i18n'

import { computed, nextTick, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  ArrowLeft,
  ArrowUpRight,
  CloudOff,
  Eye,
  EyeOff,
  LoaderCircle,
  MessagesSquare,
  RefreshCw,
  Search,
  X,
} from '@lucide/vue'
import { displayName } from '@orbit/contracts'
import { messagesOnline } from '../messages/inbox'
import { hiddenPreviews, togglePreviews } from '../messages/previewPrivacy'
import PersonMark from '../shared/PersonMark.vue'
import { dateTime, shortTime } from '../shared/feedback'
import {
  directRows,
  directReady,
  directBusy,
  directError,
  directSession,
  refreshDirect,
  preview,
} from './direct'
import DirectRoom from './DirectRoom.vue'

const route = useRoute()
const router = useRouter()
const search = ref<HTMLInputElement>()
const contacts = ref<HTMLElement>()
const term = ref('')
const peer = computed(() => {
  const raw = route.query.peer
  return typeof raw === 'string' && /^[1-9]\d{0,9}$/.test(raw) ? Number(raw) : 0
})
const active = computed(() => directRows.value.find((row) => row.peer.id === peer.value))
const hasHistory = computed(() => directRows.value.some((row) => row.last))
const normalize = (text: string) => text.normalize('NFKC').toLowerCase()
const matches = computed(() => {
  const needle = normalize(term.value.trim()).replace(/^@/, '')
  if (!needle) return directRows.value
  return directRows.value.filter(
    ({ peer }) => normalize(peer.nickname).includes(needle) || peer.name.toLowerCase().includes(needle),
  )
})
const groups = computed(() =>
  [
    { title: tr('最近会话'), rows: matches.value.filter((row) => row.last) },
    { title: tr('好友'), rows: matches.value.filter((row) => !row.last) },
  ].filter((group) => group.rows.length),
)
function open(uid: number) {
  if (peer.value === uid) return
  void router.push({ name: 'home', query: { tab: 'direct', peer: String(uid) } })
}
function back() {
  void router.push({ name: 'home', query: { tab: 'direct' } })
}
function friends() {
  void router.push({ name: 'home', query: { tab: 'friends', add: '1' } })
}
function resetSearch() {
  term.value = ''
  search.value?.focus({ preventScroll: true })
}
function navigate(event: KeyboardEvent) {
  if (event.isComposing || event.keyCode === 229) return
  const field = event.target === search.value
  if (field && event.key === 'Escape') return resetSearch()
  if (field && event.key === 'Enter' && matches.value[0]) {
    event.preventDefault()
    return open(matches.value[0].peer.id)
  }
  if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return
  const rows = [...(contacts.value?.querySelectorAll<HTMLButtonElement>('[data-peer-id]') || [])]
  const index = rows.findIndex((button) => button === event.target)
  if (!field && index < 0) return
  event.preventDefault()
  const next = field
    ? event.key === 'ArrowDown'
      ? 0
      : rows.length - 1
    : index + (event.key === 'ArrowDown' ? 1 : -1)
  ;(rows[next] || search.value)?.focus()
}
watch(term, () => {
  if (contacts.value) contacts.value.scrollTop = 0
})
watch(
  directSession,
  () => {
    term.value = ''
  },
  { flush: 'sync' },
)
watch(peer, async (id, before) => {
  if (id || !before) return
  await nextTick()
  const target = contacts.value?.querySelector<HTMLElement>('[data-peer-id="' + before + '"]')
  ;(target || search.value)?.focus()
})
</script>

<template>
  <section class="direct-view" :aria-label="tr('私信')">
    <div v-if="!messagesOnline" class="direct-empty" role="status">
      <CloudOff />
      <h2>{{ tr('连接网络后查看私信') }}</h2>
    </div>
    <div v-else-if="directError" class="direct-empty" role="alert">
      <p>{{ directError }}</p>
      <button class="outline" :disabled="directBusy" @click="refreshDirect">
        <RefreshCw />{{ tr('重新连接') }}
      </button>
    </div>
    <div v-else-if="!directReady" class="direct-empty" role="status">
      <LoaderCircle class="spinner" />{{ tr('正在获取私信') }}
    </div>
    <div v-else-if="!directRows.length" class="direct-empty">
      <MessagesSquare />
      <h2>{{ peer ? tr('暂时无法与对方私信') : tr('和好友聊一聊') }}</h2>
      <p v-if="!peer">{{ tr('先添加好友，对方同意后就能开始对话。') }}</p>
      <button v-if="!peer" class="outline" @click="friends">
        {{ tr('前往好友页') }}<ArrowUpRight />
      </button>
      <button v-else class="outline" @click="back"><ArrowLeft />{{ tr('返回私信列表') }}</button>
    </div>
    <div v-else class="direct-split" :class="{ reading: peer }">
      <aside class="direct-directory" :aria-label="tr('私信联系人')" @keydown="navigate">
        <header>
          <div class="field direct-search">
            <Search />
            <input
              ref="search"
              v-model="term"
              :aria-label="tr('搜索私信联系人')"
              :placeholder="tr('搜索好友')"
              autocomplete="off"
            />
            <button
              v-if="term"
              type="button"
              class="icon"
              :aria-label="tr('清空搜索')"
              @click="resetSearch"
            >
              <X />
            </button>
          </div>
          <button
            v-if="hasHistory"
            class="icon direct-privacy"
            :aria-pressed="hiddenPreviews"
            :aria-label="hiddenPreviews ? tr('显示消息预览') : tr('隐藏消息预览')"
            :title="hiddenPreviews ? tr('显示消息预览') : tr('隐藏消息预览')"
            @click="togglePreviews"
          >
            <EyeOff v-if="hiddenPreviews" /><Eye v-else />
          </button>
        </header>
        <div ref="contacts" class="direct-contacts">
          <section v-for="group in groups" :key="group.title">
            <h3 v-if="!term && groups.length > 1">{{ group.title }}</h3>
            <div>
              <button
                v-for="row in group.rows"
                :key="row.peer.id"
                :data-peer-id="row.peer.id"
                :aria-current="row.peer.id === peer ? 'page' : undefined"
                class="direct-person"
                :class="{ unread: row.unread }"
                @click="open(row.peer.id)"
              >
                <PersonMark :id="row.peer.id" :record="row.peer" />
                <span class="direct-identity">
                  <span class="direct-byline">
                    <strong class="ellipsis" dir="auto" :title="displayName(row.peer)">{{
                      displayName(row.peer)
                    }}</strong>
                    <span
                      v-if="row.last && !hiddenPreviews && row.peer.name !== row.peer.nickname"
                      class="handle ellipsis"
                      :title="'@' + row.peer.name"
                      >@{{ row.peer.name }}</span
                    >
                    <time
                      v-if="row.last"
                      :datetime="row.last.created"
                      :title="dateTime(row.last.created)"
                      >{{ shortTime(row.last.created) }}</time
                    >
                  </span>
                  <span class="direct-preview">
                    <span class="ellipsis" dir="auto">{{
                      hiddenPreviews ? '@' + row.peer.name : preview(row)
                    }}</span>
                    <span
                      v-if="row.unread"
                      class="direct-badge"
                      :aria-label="row.unread + tr(' 条未读私信')"
                      >{{ Math.min(99, row.unread) }}{{ row.unread > 99 ? '+' : '' }}</span
                    >
                  </span>
                </span>
              </button>
            </div>
          </section>
          <div v-if="!matches.length" class="direct-missing">
            <p role="status">{{ tr('没有找到这位好友') }}</p>
            <button class="text" @click="friends">{{ tr('前往好友页') }}<ArrowUpRight /></button>
          </div>
        </div>
      </aside>
      <DirectRoom v-if="active" :key="directSession + ':' + peer" :summary="active" @back="back" />
      <div v-else class="direct-empty standby">
        <MessagesSquare />
        <template v-if="peer">
          <h2>{{ tr('暂时无法与对方私信') }}</h2>
          <button class="outline" @click="back"><ArrowLeft />{{ tr('返回私信列表') }}</button>
        </template>
        <h2 v-else>{{ tr('选择好友开始聊天') }}</h2>
      </div>
    </div>
  </section>
</template>

<style scoped src="./directory.css"></style>
