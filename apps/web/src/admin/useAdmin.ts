import { tr } from '../i18n'
import { computed, inject, nextTick, onUnmounted, provide, ref, watch, type InjectionKey } from 'vue'
import { useRoute, useRouter, type LocationQueryRaw } from 'vue-router'
import type { OpsRange } from '@orbit/contracts'
import { me } from '../auth/session'

export type Group = 'users' | 'projects' | 'agents'
type RelationPosition = {
  uid: number
  category: 'joined' | 'owned' | 'created'
  query: string
  limit: number
  focus: string
  top: number
}
export const groups = ['users', 'projects', 'agents'] as const
export const ranges = [
  {
    value: 'today',
    get label() {
      return tr('今日')
    },
  },
  {
    value: '7d',
    get label() {
      return tr('近 7 天')
    },
  },
  {
    value: '30d',
    get label() {
      return tr('近 30 天')
    },
  },
] as const
export const periods = [
  {
    value: '24h',
    get label() {
      return tr('近 24 小时')
    },
  },
  {
    value: '7d',
    get label() {
      return tr('近 7 天')
    },
  },
] as const
export type Filters = Record<string, string | number | undefined>
export function params(values: Filters) {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined && value !== '') query.set(key, String(value))
  }
  return query.toString()
}

const key: InjectionKey<ReturnType<typeof createAdmin>> = Symbol()
export function provideAdmin() {
  const state = createAdmin()
  provide(key, state)
  return state
}
export function useAdmin() {
  return inject(key)!
}
function createAdmin() {
  const route = useRoute()
  const router = useRouter()
  const surface = ref<HTMLElement>()
  const revision = ref(0)
  const pending = ref(0)
  // Per mounted admin workspace only. Returning to a record always refetches
  // its contents. A navigation bookmark contains no project or user payload.
  let relation: RelationPosition | undefined
  function rememberRelation(position: RelationPosition) {
    relation = position
  }
  function takeRelation(uid: number) {
    const saved = relation
    relation = undefined
    return saved?.uid === uid ? saved : undefined
  }
  const range = computed<OpsRange>(() =>
    route.query.range === 'today' || route.query.range === '30d' ? route.query.range : '7d',
  )
  const period = computed(() => (route.query.period === '7d' ? '7d' : '24h'))
  const page = computed(() => Math.max(1, Math.floor(Number(route.query.page)) || 1))
  const section = computed(() => String(route.name))
  const recordView = ref<'cards' | 'table'>('cards')
  const layoutKey = computed(() => 'orbit-admin-view:' + me.value?.user.id + ':' + section.value)
  const hasRecords = computed(() => groups.some((key) => key === section.value))
  watch(
    layoutKey,
    (key) => {
      recordView.value = 'cards'
      try {
        if (hasRecords.value && localStorage.getItem(key) === 'table') recordView.value = 'table'
      } catch {
        // Preferences are optional in private browsing.
      }
    },
    { immediate: true },
  )
  function selectView(choice: 'cards' | 'table') {
    recordView.value = choice
    try {
      localStorage.setItem(layoutKey.value, choice)
    } catch {
      // The chosen layout still works during this visit.
    }
  }
  function field(name: string) {
    const value = route.query[name]
    return typeof value === 'string' ? value : ''
  }
  function selected(keys: readonly string[]): Filters {
    return Object.fromEntries(keys.map((name) => [name, field(name)]))
  }
  function update(values: Filters) {
    const query: LocationQueryRaw = { ...route.query, page: undefined, ...values }
    if ('period' in values || 'project' in values || 'result' in values || 'type' in values) {
      delete query.sliceFrom
      delete query.sliceTo
    }
    for (const name in query) if (query[name] === '') delete query[name]
    void router.replace({ query })
  }
  function visit(name: string, filters: Filters = {}, id?: number) {
    const query: LocationQueryRaw =
      name === 'settings' ? {} : name === 'calls' ? { period: period.value } : { range: range.value }
    void router.push({
      name,
      query: { ...query, ...filters },
      params: id ? { id } : {},
      state: id && route.name === 'users' && route.params.id ? { adminParent: route.fullPath } : {},
    })
  }
  function inspect(id: number) {
    relation = undefined
    const back = route.fullPath
    void router.push({
      name: route.name!,
      params: { id },
      query: route.query,
      state: { adminReturn: back },
    })
  }
  function stepDetails(id: number) {
    void router.replace({
      name: route.name!,
      params: { id },
      query: route.query,
      state: {
        adminReturn: history.state?.adminReturn ?? null,
        adminParent: history.state?.adminParent ?? null,
      },
    })
  }
  function closeDetails() {
    const list = { name: route.name!, params: { id: '' }, query: route.query }
    const parent = history.state?.adminParent
    if (
      (parent && history.state?.back === parent) ||
      history.state?.adminReturn === router.resolve(list).fullPath
    )
      router.back()
    else void router.replace(list)
  }
  const path = computed(() => JSON.stringify([route.name, route.query]))
  const positions = new Map<string, number>()
  let observer: ResizeObserver | undefined
  watch(
    path,
    async (next, previous) => {
      if (!surface.value) return
      observer?.disconnect()
      positions.set(previous, surface.value.scrollTop)
      const saved = positions.get(next) || 0
      await nextTick()
      const viewport = surface.value
      const restore = () => {
        if (!viewport || next !== path.value) return
        viewport.scrollTop = saved
        if (viewport.scrollTop >= saved - 1 || pending.value === 0) observer?.disconnect()
      }
      if (saved && viewport?.firstElementChild) {
        observer = new ResizeObserver(restore)
        observer.observe(viewport.firstElementChild)
      }
      restore()
    },
    { flush: 'pre' },
  )
  onUnmounted(() => observer?.disconnect())
  return {
    router,
    route,
    range,
    period,
    page,
    section,
    hasRecords,
    recordView,
    selectView,
    field,
    selected,
    update,
    visit,
    inspect,
    takeRelation,
    rememberRelation,
    stepDetails,
    closeDetails,
    surface,
    pending,
    revision,
    reload: () => revision.value++,
  }
}
