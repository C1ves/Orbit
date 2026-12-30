import { ref, watch, type Ref } from 'vue'
import { api } from '../shared/api'
import { errorMessage } from '../shared/feedback'
import { me } from '../auth/session'
import { projectDialog } from './panels'

// Consume the fragment before the router, including when a sign-in is needed.
// Never copy it into a login redirect, saved route or browser storage.
const incoming = ref('')
function consume() {
  if (!/^#invite=/i.test(location.hash)) return
  const code = location.hash.match(/^#invite=([a-f0-9]{12,32})$/i)?.[1]
  history.replaceState(history.state, '', location.pathname + location.search)
  if (code) incoming.value = code
}
consume()
window.addEventListener('popstate', consume)
window.addEventListener('hashchange', consume)
export function useInvite(
  entry: Ref<string>,
  error: Ref<string>,
  mode: Ref<'create' | 'join'>,
  open: (v: 'join') => void,
) {
  const preview = ref<{ name: string; id: number; joined: boolean }>()
  const checking = ref(false)
  watch(
    [() => me.value?.user.id, incoming],
    ([uid, code]) => {
      if (!uid || !code) return
      incoming.value = ''
      open('join')
      entry.value = code
    },
    { immediate: true, flush: 'post' },
  )
  watch(
    [projectDialog, entry, mode],
    ([visible, raw, type], _, cleanup) => {
      preview.value = undefined
      checking.value = false
      if (type !== 'join' || !visible) return
      error.value = ''
      const code = raw?.trim().replace(/^https?:\/\/[^/]+\/#invite=/, '')
      if (!code) return
      const controller = new AbortController()
      checking.value = true
      const timer = window.setTimeout(async () => {
        try {
          const value = await api('/projects/join/preview', { code }, 'POST', controller.signal)
          if (!controller.signal.aborted) preview.value = value
        } catch (e) {
          if (!controller.signal.aborted) error.value = errorMessage(e)
        } finally {
          if (!controller.signal.aborted) checking.value = false
        }
      }, 240)
      cleanup(() => {
        clearTimeout(timer)
        controller.abort()
      })
    },
    { flush: 'sync' },
  )
  return { preview, checking }
}
