<script setup lang="ts">
import { tr } from '../i18n'

import { computed, onBeforeUnmount, onMounted, defineAsyncComponent, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { me, user } from '../auth/session'
import { desktop, offline } from '../desktop/status'
import { homeTick, messagesOnline } from '../messages/inbox'
import DisplayOptions from '../shared/DisplayOptions.vue'
import ThemeToggle from '../shared/ThemeToggle.vue'
import DownloadLink from '../downloads/DownloadLink.vue'
import { api } from '../shared/api'
import { attempt } from '../shared/feedback'
import { press } from '../shared/press'
import { duplicateProjectNames } from './ProjectName.vue'
import HomeAccount from './HomeAccount.vue'
import HomeNav from './HomeNav.vue'
import AgendaPage from './AgendaPage.vue'
import ProjectDirectory from './ProjectDirectory.vue'
import { homeTabs } from './homeTabs'

const MessageCenter = defineAsyncComponent(() => import('../messages/MessageCenter.vue'))
const FriendView = defineAsyncComponent(() => import('../friends/FriendView.vue'))
const DirectView = defineAsyncComponent(() => import('../direct/DirectView.vue'))
const SyncStatus =
  import.meta.env.MODE === 'desktop'
    ? defineAsyncComponent(() => import('../desktop/SyncStatus.vue'))
    : undefined
defineEmits<{ open: [mode: 'create' | 'join']; logout: [] }>()
const router = useRouter(),
  key = 'orbit-route-' + user.value.id
const route = useRoute()

const tab = computed<keyof typeof homeTabs>(() => {
  const value = route.query.tab
  if (typeof value === 'string' && Object.hasOwn(homeTabs, value)) return value as keyof typeof homeTabs
  // The previous inline chat used /?peer=… without a tab. Keep that link working.
  return (!value || value === 'overview') &&
    typeof route.query.peer === 'string' &&
    /^[1-9]\d{0,9}$/.test(route.query.peer)
    ? 'direct'
    : 'projects'
})
const title = computed(() => homeTabs[tab.value].label)
const pane = ref<HTMLElement>()
watch(tab, () => pane.value?.scrollTo(0, 0))
const last = Number(localStorage.getItem(key)?.split('/')[1])
const projects = computed(() =>
  [...(me.value?.projects ?? [])].sort(
    (a, b) =>
      Number(b.id === last) - Number(a.id === last) || Number(!!a.archived) - Number(!!b.archived),
  ),
)
const duplicates = computed(() => duplicateProjectNames(projects.value))
// A single refresh after the stream opens covers both direct sign-in and a
// return from the board. Keep a fallback for proxies that block event streams.
let refreshTimer: number | undefined
let refreshing = false,
  again = false,
  closed = false
function refreshHome() {
  window.clearTimeout(refreshTimer)
  if (closed || !me.value || !messagesOnline.value) return
  if (refreshing) {
    again = true
    return
  }
  refreshing = true
  const account = me.value
  void attempt(async () => {
    try {
      const result = await api('/me')
      if (!closed && me.value === account && account.user.id === result.user.id) me.value = result
    } finally {
      refreshing = false
      if (again) {
        again = false
        refreshHome()
      }
    }
  })
}
watch(homeTick, refreshHome)
onMounted(() => {
  refreshTimer = window.setTimeout(refreshHome, 1000)
})
onBeforeUnmount(() => {
  closed = true
  window.clearTimeout(refreshTimer)
})
function resume(id: number) {
  const path = localStorage.getItem(key + ':' + id)
  const target =
    path?.startsWith('/' + id + '/') &&
    (!offline.value || /^\/\d+\/(board|doc|canvas|files)(?:\/|$)/.test(path))
      ? path
      : '/' + id + '/board'
  void router.push({ path: target, state: { orbitResume: target } })
}
</script>
<template>
  <div class="home" v-if="me" @click.capture="press">
    <header class="home-bar">
      <div class="home-band">
        <div class="personal-brand brand"><img src="/orbit.svg" alt="" /><span>Orbit</span></div>
        <HomeNav :tab="tab" />
        <div class="personal-tools">
          <DownloadLink v-if="!desktop" class="header-download" :title="tr('下载客户端与 CLI')" />
          <SyncStatus v-if="desktop" />
          <DisplayOptions />
          <ThemeToggle />
          <span class="home-separator" aria-hidden="true"></span>
          <HomeAccount @logout="$emit('logout')" />
        </div>
      </div>
    </header>
    <main ref="pane" class="home-pane" :class="{ 'chat-pane': tab === 'direct' }" :aria-label="title">
      <DirectView v-if="tab === 'direct'" />
      <div v-else class="work-page" :class="'work-' + tab" :key="tab">
        <FriendView v-if="tab === 'friends'" />
        <MessageCenter v-else-if="tab === 'inbox'" inline />
        <AgendaPage v-else-if="tab === 'agenda'" :duplicates="duplicates" />
        <ProjectDirectory
          v-else
          :projects="projects"
          :last="last"
          :duplicates="duplicates"
          @open="$emit('open', $event)"
          @visit="resume"
        />
      </div>
    </main>
  </div>
</template>
<style src="./personal.css"></style>
