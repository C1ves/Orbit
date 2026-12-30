import { tr } from '../i18n'
import { computed, ref, shallowRef, shallowReactive } from 'vue'

export const desktop = import.meta.env.MODE === 'desktop'
export const connection = ref<'checking' | 'online' | 'offline' | 'locked'>('checking')
export const connected = computed(() => !desktop || connection.value === 'online')
export const offline = computed(() => desktop && connection.value === 'offline')
export const checking = ref(false)
export const pulse = ref(0)
export const inFlight = ref(0)
export const localWrites = ref(0)
export const issue = ref('')
export const lastSync = ref<Record<number, number>>({})
export const seeding = ref(0)
export const cachedProjects = shallowReactive(new Set<string>())
export const preparingProjects = shallowReactive(new Set<string>())
export const removingProjects = shallowReactive(new Set<string>())
export const cacheFailures = shallowReactive(new Map<string, number>())
export const unavailable = computed(() =>
  Array.from(cacheFailures.values()).reduce((sum, n) => sum + n, 0),
)

export type Draft = {
  key: string
  uid: number
  project: number
  projectName: string
  projectKey: string
  access: number
  epoch: number
  resource: number
  resourceKey: string
  name: string
  kind: 'doc' | 'canvas'
  updated: number
}
export const drafts = shallowRef<Draft[]>([])
export const conflict = (draft: Draft, epoch?: number) => draft.epoch !== epoch
export const activeRooms = new Set<string>()
export const offlineUploads = ref(0)
export type HeldUpload = { uid: number; key: string; projectName: string; name: string }
export const heldUploads = shallowRef<HeldUpload[]>([])

export function storageError() {
  issue.value = tr('无法保存本机副本，请检查磁盘空间。未同步的编辑请先导出。')
}
export function interrupted(error: unknown) {
  return error instanceof TypeError || (error instanceof DOMException && error.name === 'TimeoutError')
}
// A delayed /me response cannot undo a more recent loss of connectivity.
export let interruption = 0
export function disconnected() {
  if (desktop && connection.value !== 'locked') {
    interruption++
    connection.value = 'offline'
  }
}
export function saveBlob(name: string, data: Blob) {
  const url = URL.createObjectURL(data)
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 60000)
}
