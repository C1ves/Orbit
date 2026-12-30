import { ref, watch } from 'vue'

const key = 'orbit-theme'
const root = document.documentElement
const system = matchMedia('(prefers-color-scheme: dark)')
export const dark = ref(root.dataset.theme === 'dark')

if (import.meta.env.MODE === 'desktop') {
  root.classList.add('desktop-window')
  watch(
    dark,
    (night) => {
      // Handled locally by the Windows host, including during offline startup.
      void fetch('/__orbit/theme/' + (night ? 'dark' : 'light'), { method: 'POST' }).catch(() => {})
    },
    { immediate: true },
  )
}

function apply(value?: string | null) {
  if (value === 'light' || value === 'dark') root.dataset.preference = value
  else delete root.dataset.preference
  const theme = root.dataset.preference ?? (system.matches ? 'dark' : 'light')
  root.dataset.theme = theme
  dark.value = theme === 'dark'
}

export function toggleTheme() {
  const theme = dark.value ? 'light' : 'dark'
  apply(theme)
  try {
    localStorage.setItem(key, theme)
  } catch {
    // The current tab still works when storage is unavailable.
  }
}

system.addEventListener('change', () => {
  if (!root.dataset.preference) apply()
})
window.addEventListener('storage', (event) => {
  if (event.key === key || event.key === null) apply(event.newValue)
})
