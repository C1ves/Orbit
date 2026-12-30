import { ref, watch } from 'vue'
import type { Hit } from '@orbit/contracts'
import { api } from '../shared/api'
import { project } from './data'
import { errorMessage } from '../shared/feedback'
import { offline } from '../desktop/status'
export function useSearch(skipEmpty = false) {
  const query = ref(''),
    hits = ref<Hit[]>([]),
    more = ref<number | null>(null),
    missing = ref(0),
    error = ref(''),
    loading = ref(false)
  let controller: AbortController | undefined
  async function load(offset = 0) {
    controller?.abort()
    const abort = new AbortController()
    controller = abort
    loading.value = true
    error.value = ''
    try {
      const result = await api<{ items: Hit[]; next: number | null; missing?: number }>(
        project.value + '/search?q=' + encodeURIComponent(query.value) + '&offset=' + offset,
        undefined,
        'GET',
        abort.signal,
      )
      if (!abort.signal.aborted) {
        hits.value = offset ? [...hits.value, ...result.items] : result.items
        more.value = result.next
        missing.value = result.missing ?? 0
      }
    } catch (e) {
      if (!abort.signal.aborted) error.value = errorMessage(e)
    } finally {
      if (!abort.signal.aborted) loading.value = false
    }
  }
  watch([query, offline], ([text], __, cleanup) => {
    controller?.abort()
    hits.value = []
    more.value = null
    error.value = ''
    missing.value = 0
    loading.value = !(skipEmpty && !text.trim())
    const timer = loading.value ? setTimeout(() => load(), 120) : undefined
    cleanup(() => {
      clearTimeout(timer)
      controller?.abort()
    })
  })
  return { query, hits, more, load, error, loading, missing }
}
