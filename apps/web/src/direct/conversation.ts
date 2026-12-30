import { tr } from '../i18n'
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { useRoute } from 'vue-router'
import type { DirectMessage, DirectPage, DirectSummary } from '@orbit/contracts'
import { me } from '../auth/session'
import { messagesOnline } from '../messages/inbox'
import { api, HttpError } from '../shared/api'
import { errorMessage } from '../shared/feedback'
import { randomUUID } from '../shared/browser'
import {
  directDraft,
  resetDraft,
  directRows,
  directSession,
  dropDirectPeer,
  refreshDirect,
} from './direct'

type PageMode = 'initial' | 'older' | 'newer' | 'refresh' | 'live' | 'latest'
type Placement = { id: number; align: 'edge' | 'start' }
const limit = 250

export function useConversation(summary: () => DirectSummary) {
  const route = useRoute()
  const peer = summary().peer.id
  const owner = me.value?.user.id
  const draft = directDraft(peer)
  const session = directSession.value
  const root = '/direct/' + peer
  const lifetime = new AbortController()
  const current = computed(
    () =>
      messagesOnline.value &&
      me.value?.user.id === owner &&
      session === directSession.value &&
      route.name === 'home' &&
      // Older links opened /?peer=… without a tab.
      (!route.query.tab || route.query.tab === 'direct' || route.query.tab === 'overview') &&
      route.query.peer === String(peer) &&
      directRows.value.some((row) => row.peer.id === peer),
  )
  const items = shallowRef<DirectMessage[]>([])
  const placement = shallowRef<Placement>()
  const firstUnread = ref(0)
  const readThrough = ref(summary().readThrough)
  const hasOlder = ref(false),
    hasNewer = ref(false)
  const loaded = ref(false)
  const loading = ref<PageMode | ''>('')
  const error = ref('')
  const saving = ref(false)
  const receiptError = ref(false)
  const dirtyHistory = ref(false),
    history = ref('0')
  const stale = computed(
    () =>
      loaded.value && (dirtyHistory.value || BigInt(summary().historyRevision) > BigInt(history.value)),
  )
  const ready = computed(() => current.value && loaded.value && !stale.value && !lifetime.signal.aborted)
  const unread = computed(() => (summary().latestUnread > readThrough.value ? summary().unread : 0))
  let again = false,
    reading = false
  let retryMode: PageMode = 'initial'

  function clear() {
    lifetime.abort()
    items.value = []
    loaded.value = false
  }
  watch(
    current,
    (valid) => {
      if (!valid) clear()
    },
    { flush: 'sync' },
  )
  onBeforeUnmount(clear)

  async function request<T>(path: string, body?: unknown, method?: string): Promise<T> {
    const signal = AbortSignal.any([lifetime.signal, AbortSignal.timeout(20000)])
    try {
      signal.throwIfAborted()
      const result = await api<T>(root + path, body, method, signal)
      signal.throwIfAborted()
      return result
    } catch (e) {
      if (
        current.value &&
        !lifetime.signal.aborted &&
        e instanceof HttpError &&
        [401, 403, 404, 410].includes(e.status)
      )
        dropDirectPeer(peer)
      if (signal.reason?.name === 'TimeoutError') throw Error(tr('请求超时，请重试'))
      throw e
    }
  }
  const page = (query = '') => request<DirectPage>(query)
  const incoming = (item: DirectMessage) =>
    item.sender === peer && !item.withdrawn && item.id > readThrough.value
  function remember(data: DirectPage) {
    readThrough.value = Math.max(data.readThrough, readThrough.value)
  }
  function replace(data: DirectPage) {
    items.value = data.items
    hasOlder.value = data.hasOlder
    hasNewer.value = data.hasNewer
    history.value = data.historyRevision
    dirtyHistory.value = false
  }

  // Keep a contiguous window. Only edits/withdrawals invalidate pages already
  // on screen. An ordinary arrival needs just the records after our live edge.
  async function load(mode: PageMode) {
    if (!current.value || lifetime.signal.aborted) return
    if (loading.value) {
      if (mode === 'refresh' || mode === 'live' || mode === 'initial') again = true
      return
    }
    const previous = items.value
    const first = previous[0]?.id,
      last = previous.at(-1)?.id
    if (mode === 'older' && (!first || !hasOlder.value)) return
    if (mode === 'newer' && (!last || !hasNewer.value)) return
    loading.value = mode
    error.value = ''
    try {
      if (mode === 'initial' || mode === 'latest' || !last) {
        // Usually one recent page includes all unread messages plus context.
        // If it does not, start just after the read cursor, even when it is 0.
        const start = mode !== 'latest' && summary().unread > 50
        let data = await page(start ? '?after=' + readThrough.value : '')
        remember(data)
        if (
          !start &&
          mode !== 'latest' &&
          data.hasOlder &&
          data.items.filter(incoming).length < unread.value
        ) {
          data = await page('?after=' + readThrough.value)
          remember(data)
        }
        replace(data)
        firstUnread.value = data.items.find(incoming)?.id || 0
        placement.value = {
          id: firstUnread.value,
          align: mode === 'latest' || (!firstUnread.value && !data.hasNewer) ? 'edge' : 'start',
        }
      } else if (mode === 'refresh') {
        // Re-read the bounded window, working backwards from its previous
        // right edge. This preserves the reader's place on older pages.
        const keepWindow = hasNewer.value
        const pivot = previous.at(-51)?.id ?? (hasOlder.value ? first : 0)
        let end = await page(keepWindow ? '?after=' + pivot : '')
        remember(end)
        const next = [...end.items]
        const version = end.historyRevision
        const newer = end.hasNewer
        while (end.hasOlder && next.length < limit && next[0]?.id > first) {
          end = await page('?before=' + next[0].id)
          remember(end)
          if (end.historyRevision !== version) {
            dirtyHistory.value = true
            again = true
            return
          }
          if (!end.items.length) break
          next.unshift(...end.items)
        }
        history.value = version
        dirtyHistory.value = false
        if (keepWindow) {
          // A revision is not a request to page forward across unread text.
          items.value = next.filter((message) => message.id >= first && message.id <= last)
        } else {
          hasOlder.value = end.hasOlder || next.length > limit
          hasNewer.value = newer
          items.value = next.slice(-limit)
        }
      } else {
        const older = mode === 'older'
        const data = await page(older ? '?before=' + first : '?after=' + last)
        remember(data)
        if (data.historyRevision !== history.value) {
          dirtyHistory.value = true
          again = true
          return
        }
        const next = older ? [...data.items, ...previous] : [...previous, ...data.items]
        if (older) {
          hasOlder.value = data.hasOlder
          hasNewer.value = hasNewer.value || next.length > limit
          items.value = next.slice(0, limit)
        } else {
          hasNewer.value = data.hasNewer
          hasOlder.value = hasOlder.value || next.length > limit
          items.value = next.slice(-limit)
          if (mode === 'newer' && data.items.length)
            placement.value = { id: data.items[0].id, align: 'start' }
        }
      }
      loaded.value = true
    } catch (e) {
      if (!current.value || lifetime.signal.aborted) return
      resetDraft(peer)
      retryMode = mode
      error.value = errorMessage(e)
    } finally {
      loading.value = ''
      if (again && current.value && !lifetime.signal.aborted) {
        again = false
        sync()
      }
    }
  }
  function sync() {
    if (!current.value || lifetime.signal.aborted) return
    if (loading.value) {
      again = true
      return
    }
    const info = summary()
    readThrough.value = Math.max(readThrough.value, info.readThrough)
    if (!loaded.value) return void load('initial')
    if (stale.value) return void load('refresh')
    if (!hasNewer.value && (info.last?.id || 0) > (items.value.at(-1)?.id || 0)) void load('live')
  }
  watch(() => summary().revision, sync, { immediate: true })

  async function markRead(id: number) {
    if (!ready.value || reading || id <= readThrough.value || document.hidden || !document.hasFocus())
      return
    reading = true
    try {
      const result = await request<{ readThrough: number }>('/read', { through: id })
      readThrough.value = Math.max(readThrough.value, result.readThrough)
      receiptError.value = false
      refreshDirect()
    } catch {
      if (current.value && !lifetime.signal.aborted) {
        resetDraft(peer)
        receiptError.value = true
      }
    } finally {
      reading = false
    }
  }

  async function write(action: 'send' | 'edit' | 'withdraw', body: string, item?: DirectMessage) {
    if (!ready.value || saving.value) return false
    saving.value = true
    try {
      let result: DirectMessage
      if (action === 'send') {
        // A lost response is ambiguous. Reuse the exact original key and body.
        if (draft.attempt?.body !== body) draft.attempt = { body, key: randomUUID() }
        const attempt = draft.attempt
        result = await request<DirectMessage>('', attempt)
        if (draft.attempt === attempt) {
          draft.attempt = undefined
          if (draft.text.value.trim() === body) draft.text.value = ''
        }
      } else if (item) {
        result =
          action === 'edit'
            ? await request<DirectMessage>('/' + item.id, { body, version: item.version }, 'PATCH')
            : await request<DirectMessage>('/' + item.id + '/withdraw', { version: item.version })
      } else return false
      if (!current.value || lifetime.signal.aborted) return false
      items.value = items.value.map((old) =>
        old.id === result.id && old.version <= result.version ? result : old,
      )
      refreshDirect()
      // Never jump past intervening unread pages just because a reply was sent.
      if (action === 'send' && !hasNewer.value) {
        if (!loading.value) await load('live')
        else again = true
      }
      return true
    } catch (e) {
      if (!current.value || lifetime.signal.aborted) return false
      refreshDirect()
      throw e
    } finally {
      saving.value = false
    }
  }
  return {
    peer,
    owner,
    draft: draft.text,
    items,
    firstUnread,
    hasOlder,
    hasNewer,
    loading,
    loaded,
    ready,
    error,
    saving,
    placement,
    unread,
    readThrough,
    receiptError,
    markRead,
    write,
    older: () => load('older'),
    newer: () => load('newer'),
    latest: () => load('latest'),
    retry: () => load(retryMode),
  }
}
