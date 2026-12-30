<script setup lang="ts">
import { tr, locale } from './i18n'

import { ref, watch, onMounted, onBeforeUnmount, defineAsyncComponent } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Plus } from '@lucide/vue'
import { internalPath, type Identity } from '@orbit/contracts'
import Tooltip from './shared/Tooltip.vue'
import Dialog from './shared/Dialog.vue'
import { api, HttpError } from './shared/api'
import { useInvite } from './projects/invitations'
import { useProjectCache } from './projects/cache'
import { usePresence } from './auth/presence'
import { useInbox, inboxOpen } from './messages/inbox'
import { useDirect } from './direct/direct'
import { useDirectAlerts } from './direct/alerts'
import { useFriends } from './friends/friends'
import { me, user } from './auth/session'
import { securityOpen, verification, issued } from './auth/reauth'
import ReauthDialog from './auth/ReauthDialog.vue'
import IssuedCodes from './auth/IssuedCodes.vue'
import {
  toast,
  undoAction,
  say,
  errorMessage,
  attempt,
  decision,
  confirmAction,
  finishDecision,
} from './shared/feedback'
import { projectDialog, unsaved, waitForRoomSave } from './projects/panels'
import { desktop, drafts, localWrites, offline, offlineUploads } from './desktop/status'
import { logout as logoutDesktop } from './desktop/session'
const ProfilePage = defineAsyncComponent(() => import('./auth/ProfilePage.vue'))
const SecurityDialog = defineAsyncComponent(() => import('./auth/SecurityDialog.vue'))
const MessageCenter = defineAsyncComponent(() => import('./messages/MessageCenter.vue'))
const router = useRouter(),
  route = useRoute()
usePresence()
useInbox()
useDirect()
if (desktop) useDirectAlerts()
useFriends()
useProjectCache()
const loading = ref(true),
  error = ref(''),
  type = ref<'create' | 'join'>('create'),
  entry = ref(''),
  busy = ref(false)
async function init() {
  loading.value = true
  try {
    if (route.name === 'download') return
    const identity = await api<Identity>('/me')
    me.value = identity
    if (route.name === 'login') {
      const dest = typeof route.query.next === 'string' ? internalPath(route.query.next) : ''
      await router.replace(/^\/(?![\\/])/.test(dest) && !dest.includes('#invite=') ? dest : '/')
    } else if (route.name === 'link') {
      await router.replace({ path: route.path, query: route.query, hash: route.hash, force: true })
    } else if (route.path.startsWith('/admin') && !me.value!.admin) await router.replace('/')
  } catch (e) {
    if (!(e instanceof HttpError && e.status === 401)) say(errorMessage(e))
    if (route.name !== 'login' && route.name !== 'download')
      await router.replace({
        name: 'login',
        query: { next: route.fullPath === '/' ? undefined : route.fullPath },
      })
  } finally {
    loading.value = false
  }
}
function open(mode: 'create' | 'join') {
  type.value = mode
  projectDialog.value = true
}
watch(
  projectDialog,
  () => {
    entry.value = ''
    error.value = ''
  },
  { flush: 'sync' },
)
const { preview, checking } = useInvite(entry, error, type, open)
watch(
  () => route.path,
  (path) => {
    // Start at the project directory on either client. Each card resumes its own view.
    if (me.value && route.params.p) {
      const key = 'orbit-route-' + user.value.id
      localStorage.setItem(key, path)
      localStorage.setItem(key + ':' + route.params.p, path)
    }
  },
)
watch(me, (v) => {
  if (!v) {
    finishDecision()
    void router.replace('/login')
  }
})
async function submit() {
  if (busy.value) return
  busy.value = true
  try {
    const create = type.value === 'create'
    if (!create && !preview.value) return
    const result = await api(
      create ? '/projects' : '/projects/join',
      create
        ? { name: entry.value, language: locale.value }
        : { code: entry.value.split('#invite=').pop(), project: preview.value?.id },
    )
    me.value = await api('/me')
    projectDialog.value = false
    await router.push('/' + result.id + '/board')
  } catch (e) {
    error.value = errorMessage(e)
  } finally {
    busy.value = false
  }
}
async function logout() {
  if (
    (unsaved.value ||
      (desktop &&
        (drafts.value.length || localWrites.value || offlineUploads.value || offline.value))) &&
    !(await confirmAction({
      title: tr('退出登录？'),
      description: desktop
        ? tr('将清除本机项目副本、未同步的编辑和待上传文件。请先同步或导出修改。')
        : tr('本机尚未同步的修改将丢失。'),
      action: tr('仍然退出'),
    }))
  )
    return
  await attempt(async () => {
    if (desktop) await logoutDesktop()
    else await api('/auth/logout', {})
    me.value = undefined
    await router.replace('/login')
  })
}
function warn(e: BeforeUnloadEvent) {
  if (unsaved.value || (desktop && localWrites.value > 0)) {
    e.preventDefault()
    e.returnValue = true
  }
}
let leaveTicket = 0
router.beforeEach(async (to, from) => {
  const ticket = ++leaveTicket
  if (!unsaved.value || to.path === from.path || !me.value) return true
  if (from.params.p && !me.value.projects.some((p) => p.id === Number(from.params.p))) return true
  if (from.name === 'doc' || from.name === 'canvas') {
    await waitForRoomSave.value?.()
    if (ticket !== leaveTicket) return false
    if (!unsaved.value || !me.value) return true
  }
  return confirmAction({
    title: tr('离开当前页面？'),
    description: tr('还有修改尚未保存，离开后可能丢失。'),
    action: tr('仍然离开'),
  })
})
watch(
  () => route.path,
  () => finishDecision(),
)
onMounted(async () => {
  await router.isReady()
  if (import.meta.env.MODE === 'desktop') (await import('./desktop/sync')).startDesktop()
  await init()
  window.addEventListener('beforeunload', warn)
})
onBeforeUnmount(() => {
  window.removeEventListener('beforeunload', warn)
})
</script>
<template>
  <div v-if="loading" class="center">{{ tr('正在打开 Orbit…') }}</div>
  <RouterView
    v-else-if="me || route.name === 'login' || route.name === 'download'"
    v-slot="{ Component }"
    ><component
      :is="Component"
      :key="String(route.params.p || route.matched[0]?.path)"
      @authenticated="init"
      @logout="logout"
      @open="open"
  /></RouterView>
  <MessageCenter v-if="me && inboxOpen" @close="inboxOpen = false" />
  <Dialog
    v-if="projectDialog"
    :title="type === 'create' ? tr('创建项目') : tr('加入项目')"
    @close="projectDialog = false"
  >
    <form @submit.prevent="submit">
      <label
        >{{ type === 'create' ? tr('项目名称') : tr('邀请码')
        }}<input v-model.trim="entry" autofocus required maxlength="100"
      /></label>

      <div v-if="type === 'join' && preview" class="join-preview">
        <b>{{ preview.name }}</b><span class="muted">{{
          preview.joined ? tr('你已是该项目成员') : tr('以普通成员身份加入')
        }}</span>
      </div>
      <p v-if="error" class="error">{{ error }}</p>
      <footer>
        <button type="button" @click="projectDialog = false">{{ tr('取消') }}</button><button
          class="primary"
          :disabled="busy || !entry || (type === 'join' && (!preview || checking))"
        >
          <Plus />{{ type === 'create' ? tr('创建') : tr('加入') }}
        </button>
      </footer>
    </form>
  </Dialog>
  <Dialog v-if="decision" :title="decision.title" @close="finishDecision()">
    <p v-if="decision.subject" class="decision-subject">{{ decision.subject }}</p>
    <p class="decision-description">{{ decision.description }}</p>
    <footer>
      <button autofocus type="button" @click="finishDecision()">{{ tr('取消') }}</button>
      <button
        type="button"
        class="decision-button"
        :class="{ primary: decision.tone === 'primary' }"
        @click="finishDecision(true)"
      >
        {{ decision.action }}
      </button>
    </footer>
  </Dialog>
  <ProfilePage
    v-if="me && /^[1-9]\d{0,9}$/.test(String(route.query.profile))"
    :key="user.id + ':' + route.query.profile"
    :uid="Number(route.query.profile)"
  />
  <SecurityDialog v-if="me && securityOpen" />
  <ReauthDialog v-if="verification" />
  <IssuedCodes v-if="issued" />
  <Tooltip />
  <div v-if="toast && !route.query.file" class="toast" role="status">
    {{ toast }}
    <button style="pointer-events: auto" v-if="undoAction" @click="undoAction()">
      {{ tr('撤销') }}
    </button>
  </div>
</template>
<style scoped>
.join-preview {
  display: grid;
  gap: 4px;
  background: var(--canvas);
  border-radius: var(--r2);
  padding: 16px;
  overflow-wrap: anywhere;
}
</style>
