import { tr } from '../i18n'
import {
  onMounted,
  onBeforeUnmount,
  inject,
  provide,
  shallowRef,
  watch,
  type InjectionKey,
  type ShallowRef,
} from 'vue'
import { useRouter, useRoute } from 'vue-router'
import { me, user } from '../auth/session'
import { tabId, HttpError } from '../shared/api'
import { attempt, say, errorMessage } from '../shared/feedback'
import { board, live, reset, refresh, updateTask, online, movingToTrash } from './data'
import { desktop, connected, pulse } from '../desktop/status'
import { projectFeed } from '../messages/inbox'
const channel: InjectionKey<ShallowRef<EventSource | undefined>> = Symbol()
export function onProjectEvent(type: string, handler: (event: Event) => void) {
  const stream = inject(channel)
  if (stream)
    watch(
      stream,
      (s, _, cleanup) => {
        s?.addEventListener(type, handler)
        cleanup(() => s?.removeEventListener(type, handler))
      },
      { immediate: true },
    )
}
export function useProject() {
  const router = useRouter(),
    route = useRoute()
  const stream = shallowRef<EventSource>()
  watch(
    stream,
    (source, old) => {
      if (source) projectFeed.value = { project: Number(route.params.p), source }
      else if (projectFeed.value?.source === old) projectFeed.value = undefined
    },
    { flush: 'sync' },
  )
  provide(channel, stream)
  let alive = true
  let snapshotTimer: number | undefined
  async function lostAccess(p: number) {
    if (!alive || Number(route.params.p) !== p || movingToTrash.value === p) return
    stream.value?.close()
    stream.value = undefined
    reset()
    if (me.value) {
      me.value = { ...me.value, projects: me.value.projects.filter((item) => item.id !== p) }
      say(tr('当前账号已无法访问此项目'))
      await router.replace('/')
    }
  }
  async function connect(resuming = false) {
    stream.value?.close()
    stream.value = undefined
    if (!resuming) reset()
    const p = Number(route.params.p)
    if (!p || !me.value) return
    try {
      await refresh(p)
      if (!alive || !me.value || Number(route.params.p) !== p || !connected.value) return
      const s = new EventSource('/api/projects/' + p + '/events?user=' + user.value.id + '&inbox=1')
      stream.value = s
      async function catchUp(task?: number, disconnected = false): Promise<void> {
        if (stream.value !== s || movingToTrash.value === p) return
        try {
          if (task) await updateTask(task)
          else await refresh(p)
        } catch (e) {
          if (!alive || stream.value !== s || movingToTrash.value === p) return
          if (e instanceof HttpError && [403, 404].includes(e.status)) {
            // A task can disappear while its parent project remains available.
            if (task) return catchUp()
            await lostAccess(p)
          } else if (!disconnected) say(errorMessage(e))
        }
      }
      if (import.meta.env.MODE === 'desktop') {
        s.addEventListener('snapshot-saved', () => {
          window.clearTimeout(snapshotTimer)
          snapshotTimer = window.setTimeout(() => {
            if (stream.value !== s || !connected.value) return
            void import('../desktop/sync').then((m) => m.pullProject(p)).catch(() => {})
          }, 900)
        })
      }
      s.onopen = () => {
        if (stream.value !== s) return
        live.value = true
        void catchUp()
      }
      s.onerror = async () => {
        if (stream.value !== s) return
        live.value = false
        online.value = []
        if (!navigator.onLine) return
        await catchUp(undefined, true)
      }
      s.onmessage = (e) => {
        if (stream.value !== s) return
        const data = JSON.parse(e.data)
        online.value = data.online
        if (data.changed && data.origin !== tabId) void catchUp(data.task)
      }
    } catch (e) {
      if (!alive || !me.value) return
      if (e instanceof HttpError && [403, 404].includes(e.status)) return lostAccess(p)
      say(errorMessage(e))
      if (!resuming || !board.value) await router.replace('/')
    }
  }

  if (!desktop) {
    watch(
      () => me.value?.projects,
      (projects, before) => {
        const p = Number(route.params.p)
        if (
          projects &&
          before?.some((row) => row.id === p) &&
          !projects.some((row) => row.id === p) &&
          board.value?.project.id === p &&
          movingToTrash.value !== p
        )
          void lostAccess(p)
      },
    )
  }
  if (desktop) {
    watch(connected, (ready) => {
      if (ready) return
      stream.value?.close()
      stream.value = undefined
      live.value = false
      online.value = []
    })
    watch(pulse, () => {
      if (!alive || !me.value || !connected.value) return
      if (!stream.value) void connect(true)
      else void attempt(() => refresh())
    })
    watch(
      () => me.value?.projects,
      (projects) => {
        const p = Number(route.params.p)
        if (!alive || !p || !projects) return
        const project = projects.find((row) => row.id === p)
        if (!project && board.value?.project.id === p) void lostAccess(p)
        else if (
          project &&
          board.value &&
          (project.epoch !== board.value.project.epoch ||
            project.access_epoch !== board.value.project.access_epoch)
        )
          void attempt(() => refresh(p))
      },
    )
  }
  onMounted(() => connect())
  onBeforeUnmount(() => {
    alive = false
    window.clearTimeout(snapshotTimer)
    stream.value?.close()
    stream.value = undefined
    reset()
  })
}
