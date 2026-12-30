import { tr } from '../i18n'
import { ref, computed, provide, inject, watch, onScopeDispose, type Ref, type InjectionKey } from 'vue'
import { useRoute, useRouter, type LocationQueryRaw } from 'vue-router'
import { api, HttpError } from '../shared/api'
import { errorMessage } from '../shared/feedback'
import { onProjectEvent } from '../projects/useProject'
import type { AdminData, ModelEntry } from '@orbit/contracts'

export const modes = {
  get off() {
    return tr('关闭')
  },
  get live() {
    return tr('开启')
  },
}
export const status = (m: ModelEntry) =>
  !m.enabled
    ? tr('已停用')
    : !m.capabilities
      ? tr('未测试')
      : !m.capabilities.basic
        ? tr('测试失败')
        : !m.capabilities.tools
          ? tr('仅对话')
          : tr('测试通过')
const key: InjectionKey<ReturnType<typeof create>> = Symbol()
export const provideProjectPi = (project: Ref<number>) => {
  const value = create(project)
  provide(key, value)
  return value
}
export const useProjectPi = () => inject(key)!

function create(project: Ref<number>) {
  let controller = new AbortController()
  const base = computed(() => '/projects/' + project.value + '/assistant/manage')
  function post<T = unknown>(path: string, body: unknown) {
    return api<T>(base.value + '/' + path, body, 'POST', controller.signal)
  }
  const route = useRoute(),
    router = useRouter(),
    data = ref<AdminData>(),
    revision = ref(0)
  const error = ref(''),
    pending = ref(new Set<string>()),
    success = ref(''),
    retry = ref<() => void>(),
    refreshing = ref(false),
    enableOpen = ref(false)

  const undoDefault = ref<{ id: number; prior: number | null }>()
  const tab = computed(() =>
    route.query.piView === 'calls' ? 'calls' : route.query.piView === 'settings' ? 'settings' : 'models',
  )
  function show(page: 'models' | 'calls' | 'settings', model?: number) {
    void router.push({ query: { piView: page === 'models' ? undefined : page, model } })
  }
  const blocker = computed(() => {
    const d = data.value
    if (!d) return ''
    if (d.archived) return tr('项目已归档，配置只读')
    if (d.forced) return tr('部署者已强制关闭 Pi')
    if (!d.keyReady) return tr('请联系部署者配置 PI_MASTER_KEY')
    if (d.policy === 'off') return tr('平台已关闭 Pi，暂不可测试或启用')
    if (!d.trustedHosts.length) return tr('请联系管理员开放受信模型地址')
    return ''
  })
  const canEnable = computed(
    () => !blocker.value && !!current.value && data.value!.availableModels.includes(current.value.id),
  )
  const settings = computed(() => data.value!.settings)
  const models = computed(() => data.value!.models)
  const current = computed(() => models.value.find((m) => m.id === settings.value.defaultModel))
  const live = computed(() => settings.value.mode === 'live')
  function destination(model: ModelEntry) {
    const c = data.value!.connections.find((c) => c.id === model.connection)
    return model.protocol === 'openai-completions' ? c?.chat : c?.messages
  }
  const destinations = computed(() => {
    const hosts = models.value
      .filter(
        (m) =>
          data.value!.availableModels.includes(m.id) &&
          (settings.value.selectable || m.id === settings.value.defaultModel),
      )
      .map((m) => destination(m))
      .filter(Boolean)
    return [...new Set(hosts.map((s) => new URL(s!).host))].join('、')
  })
  const modelOptions = computed(() => [
    { value: '', label: tr('全部模型') },
    ...models.value.map(({ id, name }) => ({
      value: String(id),
      label: models.value.some((m) => m.id !== id && m.name === name) ? name + ' #' + id : name,
    })),
  ])
  function modelName(id: number | null) {
    return id ? modelOptions.value.find((m) => m.value === String(id))?.label || tr('模型 #') + id : '—'
  }

  let ticket = 0
  let scheduled: number | undefined
  function updateSoon() {
    window.clearTimeout(scheduled)
    scheduled = window.setTimeout(() => void reload(), 350)
  }
  onProjectEvent('catalog-changed', updateSoon)
  onProjectEvent('open', () => {
    if (data.value) updateSoon()
  })
  async function reload() {
    window.clearTimeout(scheduled)
    const n = ++ticket
    refreshing.value = true
    error.value = ''
    retry.value = undefined
    try {
      const d = await api<AdminData>(base.value, undefined, 'GET', controller.signal)
      if (n === ticket) {
        data.value = d
        revision.value++
        return true
      }
    } catch (e) {
      if (n === ticket) {
        if (e instanceof HttpError && (e.status === 403 || e.status === 404)) data.value = undefined
        error.value = errorMessage(e)
        retry.value = reload
      }
    } finally {
      if (n === ticket) refreshing.value = false
    }
    return false
  }
  function filter(values: LocationQueryRaw) {
    const query: LocationQueryRaw = { ...route.query, page: undefined, call: undefined, ...values }
    if ('period' in values || 'type' in values || 'model' in values || 'result' in values) {
      delete query.sliceFrom
      delete query.sliceTo
    }
    void router.replace({ query })
  }
  function request<T>(path: string) {
    const params = computed(() => {
      const q = new URLSearchParams()
      for (const [k, v] of Object.entries(route.query))
        if (
          ['model', 'type', 'period', 'result', 'page', 'from', 'to', 'call'].includes(k) &&
          typeof v === 'string' &&
          v
        )
          q.set(k, v)
      if (path === 'overview') q.delete('page')
      else {
        const { sliceFrom, sliceTo } = route.query
        if (typeof sliceFrom === 'string' && typeof sliceTo === 'string') {
          q.set('period', 'custom')
          q.set('from', sliceFrom)
          q.set('to', sliceTo)
        }
      }
      return '?' + q
    })
    const result = ref<T>(),
      waiting = ref(false),
      failure = ref(''),
      attempt = ref(0)
    watch(
      [params, revision, attempt],
      async (_, __, cleanup) => {
        if (tab.value !== 'calls') return
        const abort = new AbortController()
        cleanup(() => abort.abort())
        waiting.value = true
        failure.value = ''
        try {
          const value = await api<T>(
            base.value + '/' + path + params.value,
            undefined,
            'GET',
            abort.signal,
          )
          if (!abort.signal.aborted) result.value = value
        } catch (e) {
          if (!abort.signal.aborted) {
            result.value = undefined
            failure.value = errorMessage(e)
          }
        } finally {
          if (!abort.signal.aborted) waiting.value = false
        }
      },
      { immediate: true },
    )
    return { result, waiting, failure, retryRequest: () => attempt.value++ }
  }
  async function save(field: string, value: unknown, path = 'settings', undo = false) {
    if (pending.value.has(field)) return
    pending.value.add(field)
    error.value = ''
    success.value = ''
    retry.value = undefined
    const currentController = controller
    const prior = settings.value.defaultModel
    if (field === 'defaultModel') undoDefault.value = undefined
    try {
      if (path === 'settings') {
        const body: Record<string, unknown> = { [field.startsWith('skill-') ? 'skill' : field]: value }
        if (field === 'defaultModel' || (field === 'mode' && value === 'live')) {
          const selected = field === 'defaultModel' ? value : prior
          body.expectedDefaultModel = prior
          body.expectedModelRevision = models.value.find((m) => m.id === selected)?.revision
        }
        await post(path, body)
      } else await post(path, value)
      if (currentController.signal.aborted || !(await reload())) return
      success.value = field
      if (field === 'defaultModel' && prior !== value && !undo && typeof value === 'number')
        undoDefault.value = { id: value, prior }
    } catch (e) {
      if (currentController.signal.aborted) return
      error.value = errorMessage(e)
      retry.value =
        e instanceof HttpError && e.status === 409
          ? reload
          : field === 'mode' && value === 'live'
            ? () => {
                enableOpen.value = true
              }
            : () => save(field, value, path, undo)
    } finally {
      if (!currentController.signal.aborted) pending.value.delete(field)
    }
  }
  watch(tab, () => {
    error.value = ''
    retry.value = undefined
    success.value = ''
    enableOpen.value = false
    undoDefault.value = undefined
  })
  function enable() {
    enableOpen.value = false
    void save('mode', 'live')
  }
  watch(success, (field, _, cleanup) => {
    if (!field) return
    const timer = setTimeout(() => {
      success.value = ''
    }, 2400)
    cleanup(() => clearTimeout(timer))
  })
  watch(undoDefault, (change, _, cleanup) => {
    if (!change) return
    const timer = setTimeout(() => {
      undoDefault.value = undefined
    }, 10000)
    cleanup(() => clearTimeout(timer))
  })
  watch(
    project,
    () => {
      controller.abort()
      controller = new AbortController()
      data.value = undefined
      pending.value.clear()
      success.value = ''
      enableOpen.value = false
      undoDefault.value = undefined
      void reload()
    },
    { immediate: true, flush: 'sync' },
  )
  onScopeDispose(() => {
    window.clearTimeout(scheduled)
    controller.abort()
    ticket++
  })
  return {
    tab,
    show,
    post,
    canEnable,
    blocker,
    data,
    settings,
    current,
    models,
    modelOptions,
    modelName,
    destination,
    destinations,
    enableOpen,
    enable,
    live,
    pending,
    success,
    error,
    retry,
    save,
    undoDefault,
    request,
    filter,
    reload,
    refreshing,
    router,
    route,
  }
}
