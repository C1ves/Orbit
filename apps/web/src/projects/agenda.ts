import { tr } from '../i18n'
import { computed, ref, shallowRef, watch, onMounted, onBeforeUnmount } from 'vue'
import type { Agenda, AgendaItem } from '@orbit/contracts'
import { me } from '../auth/session'
import { homeTick, messagesOnline, roomKey } from '../messages/inbox'
import { api } from '../shared/api'

export const agendaPageSize = 40

async function page(offset: number, signal: AbortSignal, filters: string) {
  const query = new URLSearchParams(filters)
  if (offset) query.set('offset', String(offset))
  const response = await api<Agenda>(
    '/me/agenda' + (query.size ? '?' + query : ''),
    undefined,
    'GET',
    signal,
  )
  signal.throwIfAborted()
  return response
}

function append(current: Agenda, next: Agenda) {
  if (current.total !== next.total || !next.items.length) return
  const combined = current.items.concat(next.items)
  if (new Set(combined.map((task) => task.id)).size !== combined.length) return
  return { items: combined, total: next.total }
}

async function more(current: Agenda, changed: boolean, signal: AbortSignal, filters: string) {
  const start = current.items.length
  if (!changed) {
    const result = append(current, await page(start, signal, filters))
    if (result) return result
  }
  // An insertion or completion before the offset shifts later pages. Replace
  // the visible prefix atomically, only when the reader asks to continue.
  const end = start + agendaPageSize
  for (let attempt = 0; attempt < 2; attempt++) {
    let result: Agenda | undefined = await page(0, signal, filters)
    while (result && result.items.length < Math.min(result.total, end))
      result = append(result, await page(result.items.length, signal, filters))
    if (result) return result
  }
  throw Error(tr('待办仍在变化，请重试'))
}

export function useAgenda() {
  const items = shallowRef<AgendaItem[]>([])
  const status = ref<'all' | 'todo' | 'doing'>('all')
  const search = ref('')
  const keyword = ref('')
  const searching = computed(() => search.value.trim() !== keyword.value)
  watch(search, (input, _, cleanup) => {
    const term = input.trim()
    if (!term) {
      keyword.value = ''
      return
    }
    const timeout = window.setTimeout(() => {
      keyword.value = term
    }, 180)
    cleanup(() => window.clearTimeout(timeout))
  })
  const filters = computed(() => {
    const query = new URLSearchParams()
    if (status.value !== 'all') query.set('state', status.value)
    if (keyword.value) query.set('q', keyword.value)
    return query.toString()
  })
  const total = ref(0)
  const busy = ref(false)
  const failed = ref(false)
  const projects = computed(
    () => new Map(me.value?.projects.filter((p) => !p.archived).map((p) => [p.id, p])),
  )
  const available = computed(() => messagesOnline.value && !!me.value && projects.value.size > 0)
  const scope = computed(() =>
    available.value
      ? [me.value?.user.id, ...Array.from(projects.value.values(), roomKey).sort()].join(':')
      : '',
  )
  const tasks = computed(() =>
    items.value.flatMap((item) => {
      const p = projects.value.get(item.project)
      return p && roomKey(item) === roomKey(p) ? [{ ...item, name: p.name }] : []
    }),
  )
  let request: AbortController | undefined
  let last = 0
  let again = false
  let changed = false
  async function refresh(next = false) {
    if (!available.value) return
    // A continuous stream of edits must not cancel a slower connection's
    // in-flight response. Collapse the outstanding signals into one pull.
    if (request) {
      if (!next) again = true
      return
    }
    const job = new AbortController()
    request = job
    const reconcile = changed
    changed = false
    again = false
    busy.value = true
    const timeout = window.setTimeout(() => job.abort('timeout'), 15000)
    last = Date.now()
    try {
      const response = next
        ? await more({ items: items.value, total: total.value }, reconcile, job.signal, filters.value)
        : await page(0, job.signal, filters.value)
      job.signal.throwIfAborted()
      failed.value = false
      items.value = response.items
      total.value = response.total
    } catch {
      if (request === job) {
        items.value = []
        total.value = 0
        failed.value = true
      }
    } finally {
      window.clearTimeout(timeout)
      if (request === job) {
        request = undefined
        busy.value = false
        if (again && next) changed = true
        else if (again && !document.hidden) void refresh()
      }
    }
  }
  watch(
    [scope, filters],
    () => {
      request?.abort()
      request = undefined
      again = false
      changed = false
      items.value = []
      total.value = 0
      failed.value = busy.value = false
      if (available.value) void refresh()
    },
    { immediate: true, flush: 'sync' },
  )
  let timer: number | undefined
  watch(homeTick, () => {
    // Never reset someone who is partway through a paginated task list.
    if (items.value.length > agendaPageSize) changed = true
    else if (available.value) void refresh()
  })
  function visible() {
    if (
      !document.hidden &&
      !busy.value &&
      items.value.length <= agendaPageSize &&
      (again || Date.now() - last > 15000)
    )
      void refresh()
  }
  onMounted(() => {
    document.addEventListener('visibilitychange', visible)
    timer = window.setInterval(visible, 60000)
  })
  onBeforeUnmount(() => {
    request?.abort()
    request = undefined
    window.clearInterval(timer)
    document.removeEventListener('visibilitychange', visible)
  })
  return { available, tasks, total, busy, failed, refresh, status, search, searching }
}
