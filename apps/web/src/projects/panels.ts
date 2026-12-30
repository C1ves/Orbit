import { ref, shallowRef } from 'vue'
import type { Task, Selection, Source, InkPreview, SpaceMessage } from '@orbit/contracts'
import { localPath } from '../routeHistory'
export const panel = ref<'task' | 'assistant' | ''>(''),
  active = ref<number>()
export const choices = shallowRef<(Selection | InkPreview)[]>([])
export type TaskFormInput =
  | { edit?: Task; source?: never; choose?: never; discussion?: never }
  | { edit?: never; source: Selection; choose?: boolean; discussion?: never }
  | { edit?: never; source?: never; choose?: never; discussion: SpaceMessage }
export const taskForm = shallowRef<TaskFormInput>()
export const projectDialog = ref(false)
export const locate = ref<Source>()
export const unsaved = ref(false)
export const waitForRoomSave = shallowRef<() => Promise<void>>()
import type { Router } from 'vue-router'
import { inject, type InjectionKey, type Ref } from 'vue'
export const toolbarKey: InjectionKey<Ref<HTMLElement | undefined>> = Symbol()
export const useToolbar = () => inject(toolbarKey)!
let router: Router
export function bindRouter(value: Router) {
  router = value
}
export function setPanel(query: Record<string, string | undefined>) {
  const r = router.currentRoute.value
  const state = { orbitPanel: true }
  void router[panel.value ? 'replace' : 'push']({
    path: r.path,
    query: { ...r.query, task: undefined, pi: undefined, fromTask: undefined, ...query },
    state,
  })
}
export function hasParentEntry(path: string) {
  const previous = history.state?.back
  return typeof previous === 'string' && localPath(previous).split(/[?#]/, 1)[0] === path
}
export function closePanel() {
  const r = router.currentRoute.value
  if (history.state?.orbitPanel && hasParentEntry(r.path)) router.back()
  else
    void router.replace({
      path: r.path,
      query: { ...r.query, task: undefined, pi: undefined, fromTask: undefined },
    })
}
export function openTask(id: number) {
  setPanel({ task: String(id) })
}
export function ask(items: (Selection | InkPreview)[] = []) {
  choices.value = items
  const fromTask = active.value && !items.length ? String(active.value) : undefined
  setPanel({ pi: '1', fromTask })
}
