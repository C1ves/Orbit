import { ref, shallowRef, watch } from 'vue'
import { api, HttpError } from '../shared/api'
import { errorMessage } from '../shared/feedback'
import { me } from '../auth/session'
import { useAdmin } from './useAdmin'

export function useResource<T>(path: () => string | undefined) {
  const data = shallowRef<T>()
  const loading = ref(false)
  const error = ref('')
  const version = ref(0)
  const { pending, revision, router } = useAdmin()
  function reload() {
    version.value++
  }
  watch(
    [path, version, revision],
    async ([url], previous, cleanup) => {
      const abort = new AbortController()
      let counted = false
      function finish() {
        if (counted) {
          counted = false
          pending.value--
        }
      }
      cleanup(() => {
        abort.abort()
        finish()
      })
      error.value = ''
      loading.value = !!url
      if (!url || url !== previous?.[0]) data.value = undefined
      if (!url) return
      pending.value++
      counted = true
      try {
        const result = await api<T>(url, undefined, 'GET', abort.signal)
        if (!abort.signal.aborted) data.value = result
      } catch (e) {
        if (abort.signal.aborted) return
        error.value = errorMessage(e)
        data.value = undefined
        if (e instanceof HttpError && e.status === 403 && me.value) {
          const updated = await api('/me').catch(() => undefined)
          if (
            !abort.signal.aborted &&
            updated &&
            updated.user.id === me.value?.user.id &&
            !updated.admin
          ) {
            me.value = updated
            void router.replace('/')
          }
        }
      } finally {
        finish()
        if (!abort.signal.aborted) loading.value = false
      }
    },
    { immediate: true },
  )
  return { data, error, loading, reload }
}
