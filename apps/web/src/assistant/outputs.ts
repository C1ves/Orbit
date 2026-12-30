import { tr } from '../i18n'
import { computed, onBeforeUnmount, reactive, shallowRef, watch, type Ref } from 'vue'
import {
  scopeRank,
  roomIdentity,
  type ChatMessage,
  type ChatOutput,
  type ChatOutputWrite,
  type ChatReference,
  type Scope,
} from '@orbit/contracts'
import { api, HttpError } from '../shared/api'
import { me, user } from '../auth/session'
import { board, project, refresh, resource, task } from '../projects/data'
import { errorMessage, say } from '../shared/feedback'

type Fields = Pick<ChatOutput, 'title' | 'acceptance' | 'content'>
export type Output = ChatOutput & {
  message: number
  thread: number
  receiver: string
  scope: Scope
  original: Fields
  checked: boolean
  editing: boolean
  saving: boolean
  publishing: boolean
  dirty: boolean
  error: string
  conflict?: ChatOutput
}
export const published = (o: ChatOutput) => !!(o.task || o.resource)
export function summary(o: ChatOutput) {
  if (o.task) return task(o.task)?.title || o.title
  if (o.key !== 'document') return o.title || tr('未命名任务')
  if (o.resource) return resource(o.resource)?.name || o.title
  return (
    o.title ||
    (o.content?.match(/^#\s+(.+)$/m)?.[1] || o.content?.split('\n')[0])?.trim().slice(0, 90) ||
    tr('Pi 文档')
  )
}
function fields(o: ChatOutput): Fields {
  return o.key === 'document'
    ? { title: summary(o), content: o.content }
    : { title: o.title, acceptance: o.acceptance }
}
function same(a: Fields, b: Fields) {
  return a.title === b.title && a.acceptance === b.acceptance && a.content === b.content
}
function cache<T>(key: string): T | undefined {
  const raw = sessionStorage.getItem(key)
  if (!raw) return
  try {
    return JSON.parse(raw)
  } catch {
    sessionStorage.removeItem(key)
  }
}
const address = (message: number, key: string) => message + ':' + key
type Queued = { editing: boolean; checked: boolean; value: ChatOutput }
type Legacy = {
  editing: boolean
  content: string
  items?: Array<{ key: string; title: string; acceptance: string; checked: boolean }>
}

// The workspace owns drafts. Closing the panel or expanding a conversation doesn't unmount the writer.
export function useOutputs(
  base: string,
  thread: Ref<number | undefined>,
  receiver: Readonly<Ref<string>>,
  scope: Readonly<Ref<Scope>>,
) {
  const owner = user.value.id,
    p = board.value!.project.id
  const initial = board.value!.project
  const prefix = 'orbit-result:' + roomIdentity(owner, initial) + project.value + ':'
  const pending = (o: Output) => prefix + 'pending:' + o.thread + ':' + address(o.message, o.key)
  const pointer = (id: number) => prefix + 'reference:' + id
  const path = (o: Output) => base + '/threads/' + o.thread + '/messages/' + o.message
  const entries = new Map<string, Output>()
  const forgotten = new Set<number>()
  const timers = new Map<Output, number>()
  const writes = new Map<Output, Promise<boolean>>()
  const selected = shallowRef<Output>()
  let alive = true
  const owns = () =>
    me.value?.user.id === owner &&
    board.value?.project.id === p &&
    board.value.project.epoch === initial.epoch &&
    board.value.project.access_epoch === initial.access_epoch
  function allowed(o: Output) {
    return (
      owns() &&
      o.thread === thread.value &&
      !!receiver.value &&
      o.receiver === receiver.value &&
      scopeRank(o.scope) <= scopeRank(scope.value) &&
      !o.conflict
    )
  }
  function detach() {
    if (selected.value) sessionStorage.removeItem(pointer(selected.value.thread))
    selected.value = undefined
  }
  function use(o: Output) {
    if (!allowed(o)) return
    selected.value = o
    sessionStorage.setItem(
      pointer(o.thread),
      JSON.stringify({ message: o.message, key: o.key, receiver: o.receiver, scope: scope.value }),
    )
  }
  // A later switch back must not silently authorize a draft detached by a model or scope change.
  watch([receiver, scope], () => detach(), { flush: 'sync' })
  watch(
    thread,
    (id) => {
      selected.value = undefined
      // Retain an unresolved edit, but don't keep every opened thread's contents in memory.
      for (const [key, o] of entries) {
        if (o.thread !== id && !o.dirty && !o.saving && !o.publishing) entries.delete(key)
      }
    },
    { flush: 'sync' },
  )
  function reference(): ChatReference | undefined {
    const o = selected.value
    if (!o || !allowed(o)) return
    return { message: o.message, key: o.key, ...(published(o) ? {} : fields(o)) }
  }
  const label = computed(() => {
    const o = selected.value
    if (!o) return ''
    const kind = o.resource
      ? tr('共享文档')
      : o.task
        ? tr('项目任务')
        : o.key === 'document'
          ? tr('私有草稿')
          : tr('任务草稿')
    return kind + ' · ' + (summary(o) || tr('未命名任务'))
  })
  function cancel(o: Output) {
    clearTimeout(timers.get(o))
    timers.delete(o)
  }
  function backup(o: Output) {
    if (forgotten.has(o.thread) || !o.dirty) return sessionStorage.removeItem(pending(o))
    const value = {
      key: o.key,
      revision: o.revision,
      title: o.title,
      content: o.content,
      acceptance: o.acceptance,
    }
    try {
      sessionStorage.setItem(
        pending(o),
        JSON.stringify({ value, checked: o.checked, editing: o.editing }),
      )
    } catch {
      o.error = tr('本地空间不足，请保持页面打开直至同步完成')
    }
  }
  function apply(o: Output, remote: ChatOutput) {
    if (remote.revision < o.revision) return
    cancel(o)
    Object.assign(o, remote, { dirty: false, conflict: undefined, error: '' })
    if (published(o)) o.editing = false
    else if (remote.content !== undefined && !o.saving) o.editing = true
    backup(o)
  }
  function merge(o: Output, remote: ChatOutput) {
    if (remote.revision <= o.revision || (o.conflict && remote.revision < o.conflict.revision)) return
    if (o.dirty && !same(fields(o), remote)) {
      cancel(o)
      o.conflict = remote
      o.error = ''
      if (selected.value === o) detach()
    } else apply(o, remote)
  }
  function delayed(o: Output) {
    cancel(o)
    if (!o.conflict && !forgotten.has(o.thread))
      timers.set(
        o,
        window.setTimeout(() => void persist(o), 500),
      )
  }
  function edit(o: Output) {
    if (published(o) || o.publishing) return
    // Derive a plain reply's document title from its edited heading on every save.
    if (o.key === 'document' && !o.original.title) o.title = undefined
    o.dirty = true
    o.error = ''
    backup(o)
    if (allowed(o)) use(o)
    else detach()
    delayed(o)
  }
  function flushEdit(o: Output) {
    if (o.dirty && !o.conflict && !o.saving) void persist(o)
  }
  async function write(o: Output, publish: boolean, legacyKey?: string) {
    o.saving = true
    o.error = ''
    const body: ChatOutputWrite = {
      accessEpoch: initial.access_epoch,
      projectEpoch: initial.epoch,
      key: o.key,
      revision: o.revision,
      ...fields(o),
      publish,
      legacyKey,
    }
    try {
      const saved = await api<ChatOutput>(path(o) + '/outputs', body)
      if (saved.revision < o.revision) return published(o)
      if (!same(fields(o), body) && !published(saved)) {
        // Edits continued while this autosave was on the wire.
        o.revision = saved.revision
        backup(o)
        if (alive) delayed(o)
      } else if (published(saved) && !same(fields(o), body)) merge(o, saved)
      else apply(o, saved)
      if (published(o) && owns()) {
        try {
          await refresh(p)
        } catch {
          say(tr('已保存，项目列表暂未刷新'))
        }
      }
      return !o.conflict
    } catch (e) {
      if (e instanceof HttpError && e.status === 409) {
        try {
          const updated = await api<ChatMessage>(path(o))
          const remote = updated.outputs?.find((item) => item.key === o.key)
          if (remote) {
            // Never replace even an unedited suggestion during an explicit publish.
            o.dirty = true
            backup(o)
            merge(o, remote)
            if (o.conflict || published(o)) return published(o)
          }
        } catch {
          /* Keep the local snapshot and offer retry. */
        }
      }
      if (published(o)) return true
      o.error = errorMessage(e)
      return false
    } finally {
      o.saving = false
    }
  }
  async function persist(o: Output, publish = false, legacyKey?: string): Promise<boolean> {
    cancel(o)
    if (o.publishing || o.conflict || !owns() || forgotten.has(o.thread)) return false
    if (published(o)) return true
    if (publish) o.publishing = true
    try {
      // Serialize per suggestion. Different suggestions can succeed or fail independently.
      while (writes.has(o)) await writes.get(o)
      cancel(o)
      if (published(o)) return true
      if (o.conflict || !owns() || forgotten.has(o.thread) || (!publish && !o.dirty && !legacyKey))
        return false
      const request = write(o, publish, legacyKey)
      writes.set(o, request)
      try {
        return await request
      } finally {
        writes.delete(o)
      }
    } finally {
      if (publish) o.publishing = false
    }
  }
  function resolve(o: Output, useLocal: boolean) {
    const other = o.conflict
    if (!other) return
    if (!useLocal) return apply(o, other)
    if (published(other)) return
    o.revision = other.revision
    o.conflict = undefined
    edit(o)
    void persist(o)
  }
  function slot(m: ChatMessage, key = 'document'): Output {
    const id = address(m.id, key)
    let o = entries.get(id)
    if (o) return o
    const item = m.data.items?.find((t) => t.key === key)
    const original: Fields = item
      ? { title: item.title, acceptance: item.acceptance }
      : { title: m.data.document?.title, content: m.data.document?.content ?? m.body }
    o = reactive({
      message: m.id,
      thread: thread.value!,
      scope: m.data.scope,
      receiver: m.receiver,
      original,
      key,
      revision: 0,
      ...original,
      checked: true,
      editing: !!m.data.document,
      saving: false,
      publishing: false,
      dirty: false,
      error: '',
    })
    entries.set(id, o)
    const remote = m.outputs?.find((v) => v.key === key)
    const stored = cache<Queued>(pending(o))
    const old = cache<Legacy>(prefix + 'draft:' + m.id)
    if (stored) {
      Object.assign(o, stored.value, { editing: stored.editing, checked: stored.checked, dirty: true })
    } else if (old && !remote) {
      const prior = old.items?.find((v) => v.key === key)
      if (item && prior) Object.assign(o, prior)
      else if (!item && old.content !== undefined)
        Object.assign(o, { content: old.content, editing: old.editing })
      o.dirty = !same(o, original)
      if (o.dirty) backup(o)
    }
    if (remote) merge(o, remote)
    // Never trust a cached resource ID. Only the server can match a legacy operation.
    const legacyKey = !remote && !item && !m.data.document && sessionStorage.getItem(prefix + m.id)
    if (legacyKey && localStorage.getItem(prefix + legacyKey)) void persist(o, false, legacyKey)
    else if (o.dirty && !o.conflict) delayed(o)
    return o
  }
  function update(m: ChatMessage) {
    for (const remote of m.outputs ?? []) {
      const o = entries.get(address(m.id, remote.key))
      if (o) merge(o, remote)
    }
  }
  async function restore(list: ChatMessage[]) {
    const id = thread.value
    if (!id || selected.value || !receiver.value) return
    const key = pointer(id)
    const saved = cache<{ message: number; key: string; receiver: string; scope: Scope }>(key)
    if (!saved) return
    if (saved.receiver !== receiver.value || saved.scope !== scope.value)
      return sessionStorage.removeItem(key)
    try {
      const m =
        list.find((v) => v.id === saved.message) ??
        (await api<ChatMessage>(base + '/threads/' + id + '/messages/' + saved.message))
      if (id !== thread.value || selected.value || !alive || !sessionStorage.getItem(key)) return
      if (
        m.role === 'assistant' &&
        (saved.key === 'document' || m.data.items?.some((t) => t.key === saved.key))
      )
        use(slot(m, saved.key))
    } catch {
      if (thread.value === id) say(tr('无法恢复引用，请重新选择'))
    }
  }
  function forget(id: number) {
    forgotten.add(id)
    sessionStorage.removeItem(pointer(id))
    // A deleted thread can have unsent edits on a page not loaded in this tab.
    const pendingPrefix = prefix + 'pending:' + id + ':'
    for (const key of Object.keys(sessionStorage))
      if (key.startsWith(pendingPrefix)) sessionStorage.removeItem(key)
    for (const [key, o] of entries)
      if (o.thread === id) {
        cancel(o)
        sessionStorage.removeItem(pending(o))
        sessionStorage.removeItem(prefix + 'draft:' + o.message)
        sessionStorage.removeItem(prefix + o.message)
        entries.delete(key)
      }
    if (selected.value?.thread === id) detach()
  }
  function flush() {
    for (const o of entries.values()) flushEdit(o)
  }
  window.addEventListener('online', flush)
  document.addEventListener('visibilitychange', flush)
  onBeforeUnmount(() => {
    alive = false
    window.removeEventListener('online', flush)
    document.removeEventListener('visibilitychange', flush)
    for (const o of timers.keys()) cancel(o)
    flush()
  })
  return {
    slot,
    update,
    restore,
    selected,
    label,
    reference,
    allowed,
    use,
    detach,
    edit,
    flushEdit,
    persist,
    resolve,
    forget,
  }
}
