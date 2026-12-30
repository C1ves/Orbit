import { onUnmounted, watch } from 'vue'
import { me } from './session'
import { api } from '../shared/api'

// A tab can be present without being active. Polls never stand in for human input.
export function usePresence() {
  let lastActivity = 0
  function heartbeat() {
    if (me.value && !document.hidden) void api('/account/heartbeat', {}).catch(() => {})
  }
  function interact(event: Event) {
    if (!event.isTrusted || !me.value || document.hidden || Date.now() - lastActivity < 30000) return
    lastActivity = Date.now()
    void api('/account/activity', {}).catch(() => {
      lastActivity = 0
    })
  }
  const timer = setInterval(heartbeat, 30000)
  watch(
    () => me.value?.user.id,
    () => {
      lastActivity = 0
      heartbeat()
    },
    { immediate: true },
  )
  document.addEventListener('visibilitychange', heartbeat)
  window.addEventListener('pointerdown', interact, true)
  window.addEventListener('keydown', interact, true)
  onUnmounted(() => {
    clearInterval(timer)
    document.removeEventListener('visibilitychange', heartbeat)
    window.removeEventListener('pointerdown', interact, true)
    window.removeEventListener('keydown', interact, true)
  })
}
