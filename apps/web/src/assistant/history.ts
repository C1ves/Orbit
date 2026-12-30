import { ref, type Ref } from 'vue'
import type { ChatMessage, ChatPage } from '@orbit/contracts'
import { api } from '../shared/api'
import { errorMessage } from '../shared/feedback'
import type { useOutputs } from './outputs'

// Page cursors are server-side message IDs. A page remains valid while another device appends replies.
export function useHistory(
  base: string,
  thread: Ref<number | undefined>,
  outputs: ReturnType<typeof useOutputs>,
  error: Ref<string>,
) {
  const messages = ref<ChatMessage[]>([])
  const earlier = ref<number | null>(null),
    fetching = ref(false)
  function page(id: number, before?: number) {
    return api<ChatPage>(base + '/threads/' + id + '?limit=30' + (before ? '&before=' + before : ''))
  }
  let generation = 0
  function reset(data?: ChatPage) {
    generation++
    earlier.value = data?.next ?? null
    fetching.value = false
    messages.value = data?.items ?? []
    for (const m of messages.value) outputs.update(m)
  }
  async function older() {
    const id = thread.value,
      cursor = earlier.value,
      ticket = generation
    if (fetching.value || !id || !cursor) return
    fetching.value = true
    try {
      const data = await page(id, cursor)
      if (ticket !== generation) return
      for (const m of data.items) outputs.update(m)
      messages.value.unshift(...data.items)
      earlier.value = data.next
    } catch (e) {
      if (ticket === generation) error.value = errorMessage(e)
    } finally {
      if (ticket === generation) fetching.value = false
    }
  }
  async function sync(message?: number, reconnecting = false) {
    const id = thread.value,
      ticket = generation
    if (!id) return
    if (message) {
      const current = messages.value.find((m) => m.id === message)
      if (!current && outputs.selected.value?.message !== message) return
      const updated = await api<ChatMessage>(base + '/threads/' + id + '/messages/' + message)
      if (ticket !== generation) return
      outputs.update(updated)
      if (current) current.outputs = updated.outputs
      return
    }
    // New replies need only the tail. On reconnect, also reconcile the visible
    // pages, since another device can have edited a much older suggestion.
    const last = messages.value.findLast((m) => m.id > 0)?.id ?? 0
    const through = reconnecting ? (messages.value[0]?.id ?? last) : last
    const fresh: ChatMessage[] = []
    let batch = await page(id)
    while (ticket === generation) {
      fresh.unshift(...batch.items)
      if (!batch.next || !through || batch.next <= through) break
      batch = await page(id, batch.next)
    }
    if (ticket !== generation) return
    if (!last) earlier.value = batch.next
    const seen = new Map(messages.value.map((m) => [m.id, m]))
    for (const m of fresh) {
      outputs.update(m)
      const old = seen.get(m.id)
      if (old) old.outputs = m.outputs
      else {
        // A stopped stream leaves a temporary answer with the negative ID of
        // its user turn. Reconcile by turn, including after an immediate retry.
        const pending =
          m.role === 'assistant'
            ? messages.value.findIndex(
                (entry, i, list) =>
                  entry.id < 0 && -entry.id < m.id && (!list[i + 1] || list[i + 1].id > m.id),
              )
            : -1
        if (pending >= 0) messages.value[pending] = m
        else if (m.id > last) messages.value.push(m)
      }
    }
    const reference = outputs.selected.value?.message
    if (reconnecting && reference && !seen.has(reference)) await sync(reference)
  }
  // Restore the same paragraph when switching between the side panel and the full view.
  const position = new Map<number, { id: number; offset: number }>()
  return { messages, earlier, fetching, older, reset, sync, page, position }
}
