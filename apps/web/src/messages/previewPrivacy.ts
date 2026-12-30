import { computed, ref, watch } from 'vue'
import { me } from '../auth/session'

// A device preference shared by the conversation list and message center.
// No message, sender or project data goes into browser storage.
const key = computed(() => {
  const uid = me.value?.user.id
  return uid ? 'orbit-hide-previews:' + uid : ''
})
const hidden = ref(false)
export const hiddenPreviews = computed(() => hidden.value)

function restore() {
  try {
    hidden.value = !!key.value && localStorage.getItem(key.value) === '1'
  } catch {
    hidden.value = true
  }
}
watch(key, restore, { immediate: true, flush: 'sync' })
window.addEventListener('storage', (event) => {
  if (event.key === null || event.key === key.value) restore()
})

export function togglePreviews() {
  if (!key.value) return
  hidden.value = !hidden.value
  try {
    if (hidden.value) localStorage.setItem(key.value, '1')
    else localStorage.removeItem(key.value)
  } catch {
    // The current window can still hide previews with storage disabled.
  }
}
