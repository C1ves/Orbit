import { tr } from '../i18n'
import { computed, onBeforeUnmount, ref, shallowRef, watch, type ComputedRef } from 'vue'
import { useRoute } from 'vue-router'
import type { MessageInput, MessagePage, MessageSend, SpaceMessage, SpaceRef } from '@orbit/contracts'
import { me, user } from '../auth/session'
import { board } from '../projects/data'
import { useLibrary } from '../files/library'
import { api, HttpError } from '../shared/api'
import { errorMessage, say } from '../shared/feedback'
import {
  inboxError,
  inboxReady,
  inboxTick,
  messagesOnline,
  refreshInbox,
  roomKey,
  summaries,
} from './inbox'

type Position = { id: number; mode: 'jump' | 'latest' | 'unread'; ticket: number }
type WindowState = { project: number; items: ComputedRef<SpaceMessage[]> }
const visible = shallowRef<WindowState>()
export function visibleMessage(project: number, id: number) {
  return visible.value?.project === project
    ? visible.value.items.value.find((row) => row.id === id)
    : undefined
}

export function useRoomMessages() {
  const route = useRoute()
  const context = board.value!.project
  const p = context.id,
    uid = user.value.id,
    scope = roomKey(context)
  const base = '/projects/' + p + '/messages'
  const library = useLibrary()
  const summary = computed(() => summaries.value.find((s) => s.project === p && roomKey(s) === scope))
  const permitted = computed(
    () =>
      me.value?.user.id === uid &&
      board.value?.project.id === p &&
      roomKey(board.value.project) === scope &&
      me.value.projects.some((s) => s.id === p && roomKey(s) === scope),
  )
  const online = computed(
    () => !!(messagesOnline.value && permitted.value && inboxReady.value && summary.value),
  )
  const loading = ref(true),
    olderBusy = ref(false),
    newerBusy = ref(false)
  const hasOlder = ref(false),
    hasNewer = ref(false),
    firstUnread = ref(0),
    readThrough = ref(0)
  const history = shallowRef<SpaceMessage[]>([])
  const validated = ref(false),
    notice = ref(''),
    target = shallowRef<Position>()
  const error = computed(() => inboxError.value || notice.value)
  const unread = computed(() => summary.value?.unread || 0)
  const taskMap = computed(() => new Map(board.value?.tasks.map((t) => [t.id, t])))
  const docs = computed(
    () => new Map(board.value?.resources.filter((r) => r.kind === 'doc').map((r) => [r.id, r.name])),
  )
  const people = computed(() => new Map(board.value?.members.map((person) => [person.id, person])))
  function reference(row: SpaceRef): SpaceRef {
    const { kind, id } = row
    if (kind === 'doc') return { kind, id, name: docs.value.get(id) ?? null }
    if (kind === 'file') {
      const file = library.entry(id)
      return {
        kind,
        id,
        name: !library.ready.value
          ? row.name
          : file && !file.trashed && file.kind !== 'folder'
            ? file.name
            : null,
      }
    }
    const t = taskMap.value.get(id)
    return t ? { kind, id, name: t.title, num: t.num } : { kind, id, name: null }
  }
  // The board and file library already reconcile moves, trash and renames.
  // Resolve references against them without copying content into local storage.
  const items = computed<SpaceMessage[]>(() => {
    if (!online.value || !validated.value) return []
    return history.value.map((row) => {
      const t = row.task && taskMap.value.get(row.task.id)
      return {
        ...row,
        author: people.value.get(row.author.id) ?? row.author,
        refs: row.refs.map(reference),
        task: t ? { id: t.id, num: t.num, title: t.title } : null,
        reply: row.reply
          ? { ...row.reply, author: people.value.get(row.reply.author.id) ?? row.reply.author }
          : null,
      }
    })
  })
  const view = { project: p, items }
  visible.value = view
  let alive = true,
    token = 0,
    sequence = 0,
    revision: string | undefined
  let controller = new AbortController()
  let queue = Promise.resolve()
  let awaitingDelta = false,
    queuedRead = 0,
    ackBusy = false
  let markTimer: number | undefined
  const focusId = () =>
    /^[1-9]\d{0,9}$/.test(String(route.query.message || '')) && Number(route.query.message) <= 2147483647
      ? Number(route.query.message)
      : 0
  const valid = (n: number) => alive && n === token && online.value
  function interrupt() {
    token++
    controller.abort()
    controller = new AbortController()
    queue = Promise.resolve()
    awaitingDelta = false
    window.clearTimeout(markTimer)
    queuedRead = 0
    olderBusy.value = newerBusy.value = ackBusy = false
  }
  function clear() {
    interrupt()
    validated.value = false
    history.value = []
    target.value = undefined
    revision = undefined
    readThrough.value = firstUnread.value = 0
    hasOlder.value = hasNewer.value = false
  }
  function enqueue(run: (n: number) => Promise<void>) {
    const n = token
    const next = queue.then(async () => {
      if (!valid(n)) return
      try {
        await run(n)
        if (valid(n)) notice.value = ''
      } catch (e) {
        if (!valid(n)) return
        if (e instanceof HttpError && [401, 403, 404].includes(e.status)) {
          clear()
          refreshInbox()
        }
        loading.value = false
        notice.value = errorMessage(e)
      }
    })
    queue = next
    return next
  }
  function position(id: number, mode: Position['mode']) {
    target.value = { id, mode, ticket: ++sequence }
  }
  function merge(updates: SpaceMessage[]) {
    if (!updates.length) return
    const index = new Map(history.value.map((m) => [m.id, m]))
    for (const item of updates) {
      const before = index.get(item.id)
      if (!before || before.version <= item.version) index.set(item.id, item)
    }
    history.value = [...index.values()].sort((a, b) => a.id - b.id)
  }
  const get = (query: string) => api<MessagePage>(base + query, undefined, 'GET', controller.signal)
  function acceptRead(page: MessagePage) {
    readThrough.value = Math.max(readThrough.value, page.readThrough)
  }
  async function replace(n: number, id = 0, atEnd = false) {
    let page: MessagePage
    try {
      page = await get(id ? '?around=' + id : atEnd ? '' : '?unread=1')
    } catch (e) {
      if (!valid(n)) return
      if (!id || !(e instanceof HttpError) || e.status !== 404) throw e
      page = await get('')
      if (!valid(n)) return
      id = 0
      atEnd = true
      say(tr('未找到原消息，已打开最新消息'))
    }
    if (!valid(n)) return
    history.value = page.items
    revision = page.revision
    acceptRead(page)
    hasNewer.value = page.hasNewer
    hasOlder.value = page.hasOlder
    firstUnread.value = page.firstUnread
    validated.value = true
    loading.value = false
    if (id) position(id, 'jump')
    else if (!atEnd && page.firstUnread) position(page.firstUnread, 'unread')
    else position(page.latest, 'latest')
  }
  function go(id = 0, atEnd = false) {
    if (!online.value) return Promise.resolve()
    interrupt()
    loading.value = true
    return enqueue((n) => replace(n, id, atEnd))
  }
  function jump(id: number) {
    if (!online.value) return Promise.resolve()
    if (items.value.some((m) => m.id === id)) {
      position(id, 'jump')
      return Promise.resolve()
    }
    return go(id)
  }
  function latest() {
    if (!online.value) return Promise.resolve()
    if (!hasNewer.value && validated.value && history.value.at(-1)?.id === summary.value?.latest) {
      position(summary.value?.latest ?? 0, 'latest')
      return Promise.resolve()
    }
    return go(0, true)
  }
  async function extend(older: boolean) {
    const busy = older ? olderBusy : newerBusy
    const more = older ? hasOlder : hasNewer
    if (!online.value || loading.value || busy.value || !more.value) return
    const n = token
    busy.value = true
    try {
      await enqueue(async (ticket) => {
        const anchor = history.value.at(older ? 0 : -1)
        if (!anchor) return
        const page = await get((older ? '?before=' : '?after=') + anchor.id)
        if (!valid(ticket)) return
        merge(page.items)
        more.value = older ? page.hasOlder : page.hasNewer
        acceptRead(page)
      })
    } finally {
      if (n === token) busy.value = false
    }
  }
  function reconcile() {
    if (awaitingDelta || !online.value) return
    awaitingDelta = true
    void enqueue(async (n) => {
      awaitingDelta = false
      const state = summary.value
      if (!state) return
      readThrough.value = Math.max(readThrough.value, state.readThrough)
      const start = history.value[0]?.id,
        end = history.value.at(-1)?.id
      if (revision === undefined || !start || !end) {
        if (revision !== state.revision || !validated.value) await replace(n, focusId())
        return
      }
      if (state.revision === revision && validated.value) return
      const tail = !hasNewer.value
      const page = await get(
        '?since=' + revision + '&from=' + start + '&to=' + end + (tail ? '&tail=1' : ''),
      )
      if (!valid(n)) return
      if (page.reset) {
        await replace(n, tail ? 0 : end)
        return
      }
      merge(page.items)
      acceptRead(page)
      revision = page.revision
      hasNewer.value = page.hasNewer
      hasOlder.value = page.hasOlder
      if (!validated.value) {
        validated.value = true
        loading.value = false
        if (focusId() && history.value.some((row) => row.id === focusId())) position(focusId(), 'jump')
        else if (page.firstUnread && history.value.some((row) => row.id === page.firstUnread))
          position(page.firstUnread, 'unread')
        else position(history.value.at(-1)?.id || 0, 'latest')
      }
    })
  }
  async function acknowledge() {
    const n = token,
      through = queuedRead
    if (
      !valid(n) ||
      ackBusy ||
      through <= readThrough.value ||
      document.hidden ||
      !document.hasFocus() ||
      document.querySelector('dialog[open]')
    )
      return
    ackBusy = true
    try {
      const saved = await api<{ readThrough: number }>(
        base + '/read',
        { through },
        'POST',
        controller.signal,
      )
      if (valid(n)) {
        readThrough.value = Math.max(readThrough.value, saved.readThrough)
        refreshInbox()
      }
    } catch {
      if (valid(n)) refreshInbox()
    } finally {
      if (n === token) {
        ackBusy = false
        if (queuedRead > through) void acknowledge()
      }
    }
  }
  function markRead(id: number) {
    if (
      !online.value ||
      !validated.value ||
      document.hidden ||
      id <= readThrough.value ||
      !history.value.some((m) => m.id === id)
    )
      return
    queuedRead = Math.max(queuedRead, id)
    window.clearTimeout(markTimer)
    markTimer = window.setTimeout(() => void acknowledge(), 110)
  }
  async function mutate(url: string, method: string, data: unknown, append = false) {
    if (!online.value || !validated.value || board.value?.project.archived)
      throw Error(tr('当前项目仅可查看，请检查联网状态与权限'))
    // Never retry a send under a new key. If the response is interrupted,
    // the caller retains its draft and the original operation key.
    try {
      const result = await api<SpaceMessage>(url, data, method)
      if (!alive || !permitted.value || !online.value) throw Error(tr('连接已变化，请重新核对消息'))
      refreshInbox()
      if (append && (hasNewer.value || !history.value.length)) await go(0, true)
      else {
        merge([result])
        if (append) position(result.id, 'latest')
      }
      return result
    } catch (e) {
      refreshInbox()
      throw e
    }
  }
  function retry() {
    refreshInbox()
    return go(focusId())
  }
  watch(
    [online, focusId],
    ([ready, id], old) => {
      if (!ready) {
        interrupt()
        validated.value = false
        loading.value = false
        if (!permitted.value) clear()
        return
      }
      if (!old || old[1] !== id || revision === undefined) void go(id)
      else reconcile()
    },
    { immediate: true },
  )
  watch(inboxTick, reconcile)
  watch(
    permitted,
    (ok) => {
      if (!ok) clear()
    },
    { flush: 'sync' },
  )
  onBeforeUnmount(() => {
    alive = false
    clear()
    if (visible.value === view) visible.value = undefined
  })
  const ready = computed(() => online.value && validated.value)
  return {
    items,
    loading,
    olderBusy,
    newerBusy,
    hasOlder,
    hasNewer,
    online,
    ready,
    error,
    readThrough,
    firstUnread,
    unread,
    target,
    loadOlder: () => extend(true),
    loadNewer: () => extend(false),
    jump,
    latest,
    retry,
    markRead,
    send: (input: MessageSend) => mutate(base, 'POST', input, true),
    edit: (item: SpaceMessage, input: MessageInput) =>
      mutate(base + '/' + item.id, 'PATCH', { ...input, version: item.version }),
    withdraw: async (item: SpaceMessage) => {
      await mutate(base + '/' + item.id, 'DELETE', { version: item.version })
    },
  }
}
