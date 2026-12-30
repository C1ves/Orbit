import { tr } from '../i18n'
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch, type Ref } from 'vue'
import type { DirectInbox, DirectSummary } from '@orbit/contracts'
import { me } from '../auth/session'
import { socialTick, messagesOnline } from '../messages/inbox'
import { api, HttpError } from '../shared/api'

// A single in-memory directory serves both the app's badge and the direct view.
// Friendship, not membership in one particular project, determines access.
export const directRows = shallowRef<DirectSummary[]>([])
export const directUnread = computed(() =>
  directRows.value.reduce((total, row) => total + row.unread, 0),
)
export const directReady = ref(false)
export const directBusy = ref(false)
export const directError = ref('')
export const directSession = ref(0)
let running = false
let scheduled: number | undefined
let request: AbortController | undefined
let again = false

export function preview(row: DirectSummary) {
  const item = row.last
  if (!item) return '@' + row.peer.name
  const own = item.sender === me.value?.user.id
  if (item.withdrawn) return (own ? tr('你') : tr('对方')) + tr('撤回了一条消息')
  return (own ? tr('我：') : '') + item.body.slice(0, 180).replace(/\s+/g, ' ')
}
// Keep unsent text per friend during navigation. Edits of an existing,
// possibly withdrawn message end when leaving that conversation.
type Draft = { text: Ref<string>; attempt?: { body: string; key: string } }
const drafts = new Map<number, Draft>()
export function directDraft(peer: number) {
  let draft = drafts.get(peer)
  if (!draft) {
    draft = { text: ref('') }
    drafts.set(peer, draft)
  }
  return draft
}
export function resetDraft(peer: number, remove = false) {
  const draft = drafts.get(peer)
  if (!draft) return
  draft.text.value = ''
  draft.attempt = undefined
  if (remove) drafts.delete(peer)
}

function cancel() {
  request?.abort()
  request = undefined
  window.clearTimeout(scheduled)
  scheduled = undefined
  again = false
  directBusy.value = false
}
function forget(error = '') {
  cancel()
  for (const id of drafts.keys()) resetDraft(id, true)
  directSession.value++
  directRows.value = []
  directReady.value = false
  directError.value = error
}

// An explicit unfriend/block or a rejected thread request wins over any
// in-flight result captured while that person was still a contact.
export function dropDirectPeer(uid: number) {
  cancel()
  resetDraft(uid, true)
  directRows.value = directRows.value.filter((row) => row.peer.id !== uid)
  refreshDirect()
}

async function load() {
  scheduled = undefined
  const uid = me.value?.user.id
  if (!running || !uid || !messagesOnline.value) return
  const job = new AbortController()
  request = job
  directBusy.value = true
  const timer = window.setTimeout(() => job.abort('timeout'), 15000)
  try {
    const result = await api<DirectInbox>('/direct', undefined, 'GET', job.signal)
    job.signal.throwIfAborted()
    if (request !== job || uid !== me.value?.user.id || !messagesOnline.value) return
    const contacts = new Set(result.items.map((row) => row.peer.id))
    for (const id of drafts.keys()) if (!contacts.has(id)) resetDraft(id, true)
    directRows.value = result.items
    directReady.value = true
    directError.value = ''
  } catch (error) {
    if (request !== job) return
    const retry = again
    forget(
      error instanceof HttpError && error.status === 404
        ? tr('当前服务尚未启用私信')
        : tr('私信同步中断，请重新连接'),
    )
    if (retry) refreshDirect()
  } finally {
    window.clearTimeout(timer)
    if (request === job) {
      request = undefined
      directBusy.value = false
      if (again) {
        again = false
        refreshDirect()
      }
    }
  }
}
export function refreshDirect() {
  if (!running || !me.value || !messagesOnline.value) return
  if (request) {
    again = true
    return
  }
  if (scheduled === undefined) scheduled = window.setTimeout(() => void load(), 40)
}

export function useDirect() {
  running = true
  watch(
    [() => me.value?.user.id, messagesOnline],
    () => {
      forget()
      refreshDirect()
    },
    { flush: 'sync' },
  )
  // The app already owns the event stream, reconnects and visibility polling.
  watch(socialTick, refreshDirect)
  onMounted(refreshDirect)
  onBeforeUnmount(() => {
    running = false
    forget()
  })
}
