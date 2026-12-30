import { tr } from '../i18n'
import {
  computed,
  shallowReactive,
  shallowRef,
  watch,
  watchEffect,
  onBeforeUnmount,
  type Ref,
} from 'vue'
import { useRouter } from 'vue-router'
import {
  inkRefs,
  type ChatMessage,
  type InkPreview,
  type InkRef,
  type InkResult,
} from '@orbit/contracts'
import { api } from '../shared/api'
import { resource } from '../projects/data'

export const transcription = () => tr('请逐行转录手写笔迹，只输出原文。看不清的地方用 [?] 标记。')
export class InkChanged extends Error {
  constructor() {
    super(tr('原笔迹已变更，请重新识别'))
  }
}
export const inkRef = ({ resource, strokes, fingerprint }: InkRef): InkRef => ({
  resource,
  strokes,
  fingerprint,
})
export type CanvasInk = {
  id: number
  hasInk: () => boolean
  waitForSync: () => Promise<void>
  contains: (id: string) => boolean
  matches: (ref: InkRef) => Promise<boolean>
  preview: (ids?: string[]) => Promise<InkPreview>
  place: (ink: InkResult, text: string) => Promise<void>
}

// Keep stale actions out of the transcript, including when expanding Pi
// unmounts the board. Undo can make an exact geometry valid again.
export function useExpiredInk(messages: Ref<ChatMessage[]>, active: Ref<CanvasInk | undefined>) {
  const stale = shallowReactive(new Set<string>())
  const entries = computed(() =>
    messages.value.flatMap(({ id, data }) =>
      inkRefs(data).map((ref) => ({ id, ref, key: ref.resource + ':' + ref.fingerprint })),
    ),
  )
  watchEffect((cleanup) => {
    const board = active.value
    if (!board) return
    let cancelled = false
    cleanup(() => {
      cancelled = true
    })
    const seen = new Set<string>()
    for (const { key, ref } of entries.value) {
      if (ref.resource !== board.id || seen.has(key)) continue
      seen.add(key)
      void board.matches(ref).then((valid) => {
        if (cancelled) return
        if (valid) stale.delete(key)
        else stale.add(key)
      })
    }
  })
  return computed(() => new Set(entries.value.filter(({ key }) => stale.has(key)).map(({ id }) => id)))
}

// The document and the assistant are siblings. Keep just the mounted board's
// operations in the workspace, never a second Yjs connection or a URL draft.
export function useHandwriting(base: string, project: number) {
  const router = useRouter()
  const active = shallowRef<CanvasInk>()
  const ink = shallowRef<InkPreview>()
  let closed = false
  onBeforeUnmount(() => {
    closed = true
    active.value = undefined
    ink.value = undefined
  })
  function preview(
    selection: Pick<InkRef, 'resource' | 'strokes'> & Partial<Pick<InkRef, 'fingerprint'>>,
  ) {
    return api<InkPreview>(base + '/ink', selection)
  }
  function inserted(result: InkResult) {
    return active.value?.id === result.resource && active.value.contains(result.key)
  }
  async function place(result: InkResult, text: string) {
    const id = result.resource
    if (closed || resource(id)?.kind !== 'canvas') throw Error(tr('白板已移除或无权访问'))
    if (active.value?.id !== id) {
      await router.push('/' + project + '/canvas/' + id)
      const path = router.currentRoute.value.path
      if (path !== '/' + project + '/canvas/' + id) throw Error(tr('未能打开白板'))
      if (active.value?.id !== id) {
        await new Promise<void>((resolve, reject) => {
          const finish = (ok: boolean) => {
            clearTimeout(timer)
            unwatch()
            if (ok) resolve()
            else reject(Error(tr('白板尚未就绪，请返回对话重试')))
          }
          const timer = setTimeout(() => finish(false), 10000)
          const unwatch = watch([active, router.currentRoute], () => {
            if (closed || router.currentRoute.value.path !== path) finish(false)
            else if (active.value?.id === id) finish(true)
          })
        })
      }
    }
    if (closed || active.value?.id !== id) throw Error(tr('白板已切换，请重试'))
    await active.value.place(result, text)
  }
  return { active, ink, preview, inserted, place }
}
