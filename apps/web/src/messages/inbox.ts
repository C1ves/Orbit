import { tr } from '../i18n'
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { useRoute } from 'vue-router'
import type { Identity, Project, SpaceInbox, SpaceSummary } from '@orbit/contracts'
import { me } from '../auth/session'
import { connected } from '../desktop/status'
import { api, HttpError } from '../shared/api'
import { clearNotificationFor, configureNotifications, notifyMessages } from '../desktop/notifications'

// Only one feed per tab. The project stream also signals changes in the
// user's other rooms, without exposing any room identifiers or previews.
export const projectFeed = shallowRef<{ project: number; source: EventSource }>()
export const inboxOpen = ref(false)
export const inboxBusy = ref(false)
export const inboxError = ref('')
export const inboxReady = ref(false)
export const inboxTick = ref(0)
export const homeTick = ref(0)
export const profileTick = ref(0)
export const socialTick = ref(0)
export const friendsTick = ref(0)
const browserOnline = ref(navigator.onLine)
export const messagesOnline = computed(() => connected.value && browserOnline.value)
const rows = shallowRef<SpaceSummary[]>([])
export const roomKey = (p: Pick<Project, 'publicId' | 'access_epoch' | 'epoch'>) =>
  [p.publicId, p.access_epoch, p.epoch].join('/')
export const summaries = computed(() => {
  const memberships = new Map(me.value?.projects.map((p) => [p.id, roomKey(p)]))
  if (!messagesOnline.value) return []
  return rows.value.filter((row) => memberships.get(row.project) === roomKey(row))
})
export const unreadTotal = computed(() => summaries.value.reduce((n, row) => n + row.unread, 0))
export const mentionTotal = computed(() => summaries.value.reduce((n, row) => n + row.mentions, 0))
export const inboxFilter = ref<'all' | 'unread' | 'mentions'>('all')
export function openInbox(filter: 'all' | 'unread' | 'mentions' = 'all') {
  if (!me.value) return
  inboxFilter.value = filter
  inboxOpen.value = true
  refreshInbox()
}

const known = new Map<string, { latest: number; mention: number }>()
let reading: AbortController | undefined
let scheduled: number | undefined
let again = false
let running = false
let lastRequest = 0

function forget() {
  reading?.abort()
  reading = undefined
  window.clearTimeout(scheduled)
  scheduled = undefined
  again = false
  rows.value = []
  inboxReady.value = false
  inboxBusy.value = false
  inboxError.value = ''
  clearNotificationFor('project')
  inboxTick.value++
}
function sameAccess(items: SpaceSummary[], account: Identity) {
  const keys = new Map(items.map((s) => [s.project, s]))
  return (
    account.projects.length === items.length &&
    account.projects.every((p) => {
      const row = keys.get(p.id)
      return (
        row && roomKey(row) === roomKey(p) && p.name === row.name && Boolean(p.archived) === row.archived
      )
    })
  )
}

function accept(items: SpaceSummary[]) {
  const memberKeys = new Set(items.map(roomKey))
  let arrived = 0,
    mentioned = 0
  for (const [key] of known) if (!memberKeys.has(key)) known.delete(key)
  for (const row of items) {
    const key = roomKey(row),
      old = known.get(key)
    // A refresh, reopening a window or being added to a project must not
    // announce old history. Already-read changes from other devices are silent.
    if (old && row.latestUnread > old.latest) arrived++
    if (old && row.latestMention > old.mention && row.latestMention > old.latest) mentioned++
    known.set(key, { latest: row.latest, mention: row.latestMention })
  }
  rows.value = items
  inboxReady.value = true
  inboxError.value = ''
  inboxTick.value++
  if (!unreadTotal.value) clearNotificationFor('project')
  else if (arrived) notifyMessages({ unread: arrived, mentions: mentioned })
}

async function load() {
  scheduled = undefined
  const account = me.value
  if (!account || !messagesOnline.value || !running) return
  if (reading) {
    again = true
    return
  }
  const job = new AbortController()
  const active = () =>
    running && !job.signal.aborted && me.value?.user.id === account.user.id && messagesOnline.value
  reading = job
  inboxBusy.value = true
  lastRequest = Date.now()
  const timeout = window.setTimeout(() => job.abort('timeout'), 15000)
  try {
    const result = await api<SpaceInbox>('/messages', undefined, 'GET', job.signal)
    if (!active()) return
    if (!sameAccess(result.items, me.value!)) {
      // The account may have been invited, removed or restored on a
      // different device. Never use project names from an unmatched epoch.
      const updated = await api<Identity>('/me', undefined, 'GET', job.signal)
      if (!active() || updated.user.id !== account.user.id) return
      me.value = updated
      if (!active()) return
      if (!sameAccess(result.items, updated)) {
        again = true
        return
      }
    }
    accept(result.items)
  } catch (e) {
    if (reading !== job || !me.value || (!active() && job.signal.reason !== 'timeout')) return
    rows.value = []
    inboxReady.value = false
    clearNotificationFor('project')
    inboxError.value =
      e instanceof HttpError && e.status === 404
        ? tr('当前服务尚未启用项目交流')
        : tr('消息同步中断，请稍后重试')
    inboxTick.value++
  } finally {
    window.clearTimeout(timeout)
    if (reading === job) {
      reading = undefined
      inboxBusy.value = false
      if (again) {
        again = false
        refreshInbox()
      }
    }
  }
}
export function refreshInbox() {
  if (!running || !me.value || !messagesOnline.value) return
  if (reading) {
    again = true
    return
  }
  if (scheduled === undefined) scheduled = window.setTimeout(() => void load(), 30)
}

export function useInbox() {
  const route = useRoute()
  const uid = computed(() => me.value?.user.id)
  const project = computed(() => Number(route.params.p) || 0)
  const home = computed(() => route.name === 'home')
  const scope = computed(() => me.value?.projects.map(roomKey).sort().join(':'))
  running = true
  let fallback: number | undefined, retry: number | undefined
  let release: (() => void) | undefined
  const reconnect = ref(0)
  function resetScope() {
    forget()
    refreshInbox()
  }
  // A profile can be open above any project, including a different one
  // from the project whose membership just changed.
  function updateProfile() {
    if (route.query.profile) profileTick.value++
  }
  // Personal conversations are independent of project membership. A room event
  // never refreshes the friend book, and a DM never fetches project content.
  let lastFriends = 0
  function updateDirect() {
    socialTick.value++
  }
  function updateFriends() {
    lastFriends = Date.now()
    friendsTick.value++
    updateDirect()
  }
  function refreshPersonal(maxAge: number) {
    if (!document.hidden && me.value && messagesOnline.value && Date.now() - lastFriends >= maxAge)
      updateFriends()
  }
  let pendingHome = false
  function updateHome() {
    if (!home.value || !me.value || !messagesOnline.value) return
    pendingHome = document.hidden
    if (!pendingHome) homeTick.value++
  }
  function visibility() {
    if (pendingHome && !document.hidden) updateHome()
    refreshPersonal(5000)
    if (!document.hidden && Date.now() - lastRequest > 1500) refreshInbox()
  }
  function network() {
    browserOnline.value = navigator.onLine
    if (browserOnline.value) refreshInbox()
  }
  watch(
    uid,
    () => {
      known.clear()
      inboxOpen.value = false
      resetScope()
    },
    { flush: 'sync' },
  )
  watch([scope, messagesOnline], resetScope, { flush: 'sync' })
  watch(
    [uid, project, projectFeed, messagesOnline, reconnect, home],
    ([id, p, feed, online], _, dispose) => {
      if (!id || !online) return
      const source = p
        ? feed?.project === p
          ? feed.source
          : undefined
        : new EventSource('/api/messages/events?user=' + id + (home.value ? '&home=1' : ''))
      if (!source) return
      const error = () => {
        // Native EventSource reconnects automatically except when the server
        // ended the stream with an HTTP status such as expired credentials.
        if (source.readyState === EventSource.CLOSED && !p) {
          window.clearTimeout(retry)
          retry = window.setTimeout(() => reconnect.value++, 5000)
        }
        refreshInbox()
        refreshPersonal(2000)
      }
      source.addEventListener('open', refreshInbox)
      source.addEventListener('open', updateFriends)
      source.addEventListener('social', updateDirect)
      source.addEventListener('friends', updateFriends)
      source.addEventListener('friends', updateProfile)
      source.addEventListener('open', updateProfile)
      source.addEventListener('profiles', updateProfile)
      source.addEventListener('inbox-scope', updateProfile)
      source.addEventListener('inbox', refreshInbox)
      if (home.value) {
        source.addEventListener('home', updateHome)
        source.addEventListener('open', updateHome)
      }
      source.addEventListener('inbox-scope', resetScope)
      source.addEventListener('error', error)
      if (source.readyState === EventSource.OPEN) {
        refreshInbox()
        updateFriends()
      }
      dispose(() => {
        source.removeEventListener('open', refreshInbox)
        source.removeEventListener('open', updateFriends)
        source.removeEventListener('social', updateDirect)
        source.removeEventListener('friends', updateFriends)
        source.removeEventListener('friends', updateProfile)
        source.removeEventListener('open', updateProfile)
        source.removeEventListener('profiles', updateProfile)
        source.removeEventListener('inbox-scope', updateProfile)
        source.removeEventListener('inbox', refreshInbox)
        source.removeEventListener('home', updateHome)
        source.removeEventListener('open', updateHome)
        pendingHome = false
        source.removeEventListener('inbox-scope', resetScope)
        source.removeEventListener('error', error)
        window.clearTimeout(retry)
        if (!p) source.close()
      })
    },
    { immediate: true },
  )
  onMounted(() => {
    release = configureNotifications(openInbox)
    window.addEventListener('online', network)
    window.addEventListener('offline', network)
    document.addEventListener('visibilitychange', visibility)
    fallback = window.setInterval(() => {
      if (!document.hidden && Date.now() - lastRequest >= 30000) refreshInbox()
      refreshPersonal(30000)
    }, 15000)
    refreshInbox()
  })
  onBeforeUnmount(() => {
    running = false
    release?.()
    window.clearInterval(fallback)
    window.clearTimeout(retry)
    window.removeEventListener('online', network)
    window.removeEventListener('offline', network)
    document.removeEventListener('visibilitychange', visibility)
    forget()
    known.clear()
    inboxOpen.value = false
  })
}
