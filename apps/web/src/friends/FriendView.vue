<script setup lang="ts">
import { tr } from '../i18n'

import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Check, CloudOff, MessageCircle, RotateCw, Search, X } from '@lucide/vue'
import type { Person } from '@orbit/contracts'
import MyUsername from './MyUsername.vue'
import { useProfile } from '../auth/profile'
import { messagesOnline } from '../messages/inbox'
import { PeopleIcon } from '../shared/productIcons'
import { say, dateTime } from '../shared/feedback'
import PersonMark from '../shared/PersonMark.vue'
import AddFriend from './AddFriend.vue'
import FriendActions from './FriendActions.vue'
import {
  book,
  changeFriend,
  conversation,
  friendSaving,
  friendBusy,
  friendCount,
  friendError,
  refreshFriends,
  type FriendAction,
} from './friends'

const router = useRouter()
const route = useRoute()
const { openProfile } = useProfile()
const search = ref('')
const tab = computed<'friends' | 'outgoing' | 'blocked'>({
  get: () =>
    route.query.view === 'outgoing' || route.query.view === 'blocked' ? route.query.view : 'friends',
  set: (view) => {
    void router.replace({
      name: 'home',
      query: { tab: 'friends', view: view === 'friends' ? undefined : view },
    })
  },
})
const tabs = computed(
  () =>
    [
      { id: 'friends', label: tr('我的好友'), count: book.value?.friends.length },
      { id: 'outgoing', label: tr('已发申请'), count: book.value?.outgoing.length },
      { id: 'blocked', label: tr('已屏蔽'), count: book.value?.blocked.length },
    ] as const,
)
const showLists = computed(
  () => tab.value !== 'friends' || !!search.value || tabs.value.some((item) => item.count),
)
const firstContact = computed(() => !!book.value && !friendCount.value && !showLists.value)
const contacts = computed(() => {
  if (!book.value) return []
  const rows =
    tab.value === 'outgoing'
      ? book.value.outgoing
      : book.value[tab.value].map((peer) => ({ peer, id: peer.id, created: '' }))
  const term = search.value.trim().replace(/^@/, '').toLowerCase()
  if (!term) return rows
  return rows.filter(
    ({ peer }) => peer.name.toLowerCase().includes(term) || peer.nickname.toLowerCase().includes(term),
  )
})
watch([tab, messagesOnline], () => {
  search.value = ''
})
function sent() {
  tab.value = 'outgoing'
  search.value = ''
}
async function act(action: FriendAction, peer: Person, id?: number) {
  const message = await changeFriend(action, peer, id)
  if (message) say(message)
  if (message === '' && action === 'accept') {
    search.value = ''
    tab.value = 'friends'
  }
}
</script>

<template>
  <section class="friends-page" :aria-label="tr('好友管理')" :class="{ welcome: firstContact }">
    <header class="friend-title">
      <div v-if="firstContact" class="invitation">
        <PeopleIcon />
        <h1>{{ tr('添加好友') }}</h1>
        <p>{{ tr('输入对方的完整用户名，对方同意后就能私信。') }}</p>
      </div>
      <h1 v-else>{{ tr('好友') }}</h1>
      <MyUsername v-if="!firstContact" />
      <AddFriend v-if="messagesOnline && book" :focus="route.query.add === '1'" @sent="sent" />
      <MyUsername v-if="firstContact" caption />
    </header>
    <p v-if="!messagesOnline" class="contact-status" role="status">
      <CloudOff />{{ tr('联网后即可管理好友') }}
    </p>
    <div v-else-if="friendError" class="contact-status" role="status">
      {{ friendError
      }}<button class="outline" @click="refreshFriends" :disabled="friendBusy">
        <RotateCw />{{ tr('重试') }}
      </button>
    </div>
    <p v-else-if="!book" class="contact-status" role="status">{{ tr('正在同步好友…') }}</p>
    <template v-else>
      <section v-if="friendCount" class="requests" :aria-label="tr('收到的好友申请')">
        <h2>
          {{ tr('好友申请') }} <span>{{ friendCount }}</span>
        </h2>
        <article
          v-for="item in book.incoming"
          :key="item.id"
          class="contact-row incoming"
          :data-request="item.id"
        >
          <PersonMark :id="item.peer.id" :record="item.peer" />
          <div class="contact-name">
            <bdi class="ellipsis">{{ item.peer.nickname }}</bdi>
            <span class="ellipsis">@{{ item.peer.name }}</span>
          </div>
          <time :datetime="item.created">{{ dateTime(item.created) }}</time>
          <div class="contact-controls">
            <button class="outline" :disabled="friendSaving" @click="act('decline', item.peer, item.id)">
              {{ tr('拒绝') }}
            </button>
            <button class="primary" :disabled="friendSaving" @click="act('accept', item.peer, item.id)">
              <Check />{{ tr('接受') }}
            </button>
            <FriendActions :peer="item.peer" @act="act($event, item.peer)" />
          </div>
        </article>
      </section>
      <template v-if="showLists">
        <div class="contacts-head">
          <div role="group" :aria-label="tr('好友分类')" class="friend-tabs">
            <button
              v-for="t in tabs"
              :key="t.id"
              :aria-label="t.label"
              :aria-pressed="tab === t.id"
              @click="tab = t.id"
            >
              {{ t.label }}<span v-if="t.count">{{ t.count }}</span>
            </button>
          </div>
          <label v-if="book[tab].length || search" class="contact-filter">
            <Search /><input
              v-model="search"
              type="search"
              :placeholder="tr('搜索昵称或用户名')"
              :aria-label="tr('搜索联系人')"
              autocomplete="off"
              :spellcheck="false"
              @keydown.esc="!$event.isComposing && (search = '')"
            />
            <button v-if="search" class="icon" :aria-label="tr('清除搜索')" @click.prevent="search = ''">
              <X />
            </button>
          </label>
        </div>
        <div v-if="contacts.length" :key="tab" class="contacts" :class="{ people: tab === 'friends' }">
          <article
            v-for="{ peer, id, created } in contacts"
            :key="id"
            class="contact-row"
            :data-contact="peer.id"
          >
            <button
              v-if="tab === 'friends'"
              class="contact-profile"
              :aria-label="tr('查看 @') + peer.name + tr(' 的资料')"
              @click="openProfile(peer.id)"
            >
              <PersonMark :id="peer.id" :record="peer" />
              <span class="contact-name">
                <bdi class="ellipsis">{{ peer.nickname }}</bdi>
                <span class="ellipsis">@{{ peer.name }}</span>
              </span>
            </button>
            <template v-else>
              <PersonMark :id="peer.id" :record="peer" />
              <span class="contact-name">
                <bdi class="ellipsis">{{ peer.nickname }}</bdi>
                <span class="ellipsis">@{{ peer.name }}</span>
              </span>
              <time v-if="created" :datetime="created">{{ dateTime(created) }}</time>
            </template>
            <div class="contact-controls" v-if="tab === 'friends'">
              <button
                class="chat"
                @click="router.push(conversation(peer.id))"
                :aria-label="tr('发私信')"
                :title="tr('发私信')"
              >
                <MessageCircle /><span>{{ tr('发私信') }}</span>
              </button>
              <FriendActions friend :peer="peer" @act="act($event, peer)" />
            </div>
            <button
              v-else-if="tab === 'outgoing'"
              class="outline"
              :disabled="friendSaving"
              @click="act('cancel', peer, id)"
            >
              {{ tr('撤销申请') }}
            </button>
            <button v-else class="outline" :disabled="friendSaving" @click="act('unblock', peer)">
              {{ tr('取消屏蔽') }}
            </button>
          </article>
        </div>
        <div v-else class="contacts-empty" role="status">
          <Search v-if="search" /><PeopleIcon v-else />
          <p v-if="search">{{ tr('找不到匹配的联系人') }}</p>
          <template v-else-if="tab === 'friends'">
            <p>{{ tr('还没有好友') }}</p>
            <span>{{ tr('也可以从项目成员的个人主页发起好友申请。') }}</span>
          </template>
          <p v-else-if="tab === 'outgoing'">{{ tr('没有等待回应的申请') }}</p>
          <p v-else>{{ tr('没有屏蔽任何人') }}</p>
        </div>
      </template>
    </template>
  </section>
</template>
<style scoped src="./friends.css"></style>
