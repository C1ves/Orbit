import { tr } from '../i18n'
import { computed, ref } from 'vue'

export const sizes = [
  {
    value: 'small',
    get name() {
      return tr('小')
    },
    percent: 93.75,
  },
  {
    value: 'normal',
    get name() {
      return tr('标准')
    },
    percent: 100,
  },
  {
    value: 'large',
    get name() {
      return tr('大')
    },
    percent: 112.5,
  },
  {
    value: 'larger',
    get name() {
      return tr('特大')
    },
    percent: 125,
  },
] as const
type Size = (typeof sizes)[number]['value']
const root = document.documentElement
const system = matchMedia('(prefers-reduced-motion: reduce)')
const prefersReduced = ref(system.matches)
export const size = ref<Size>('normal')
export const minimal = ref(false)
export const reducedMotion = computed(() => minimal.value || prefersReduced.value)

function apply(scale: string | null, reduced: boolean) {
  const selected = sizes.find((s) => s.value === scale) ?? sizes[1]
  size.value = selected.value
  minimal.value = reduced
  if (selected.value === 'normal') {
    delete root.dataset.font
    root.style.removeProperty('font-size')
  } else {
    root.dataset.font = selected.value
    root.style.fontSize = selected.percent + '%'
  }
  if (reduced) root.dataset.motion = 'reduce'
  else delete root.dataset.motion
}
function restore() {
  try {
    apply(localStorage.getItem('orbit-font'), localStorage.getItem('orbit-motion') === 'reduce')
  } catch {
    apply(null, false)
  }
}

export function setDisplay(scale: Size, reduced: boolean) {
  apply(scale, reduced)
  try {
    localStorage.setItem('orbit-font', scale)
    localStorage.setItem('orbit-motion', reduced ? 'reduce' : 'system')
  } catch {
    /* The current view remains adjustable without local storage. */
  }
}
restore()
system.addEventListener('change', () => {
  prefersReduced.value = system.matches
})
window.addEventListener('storage', (event) => {
  if (event.key === null || event.key === 'orbit-font' || event.key === 'orbit-motion') restore()
})
