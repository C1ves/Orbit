import { computed, ref, shallowRef, type ComputedRef } from 'vue'
import { permitted, transitions, type State, type Task } from '@orbit/contracts'
import { user } from '../auth/session'
import { offline } from '../desktop/status'
import { board, mine, task, write } from '../projects/data'
import { openTask } from '../projects/panels'
import { attempt } from '../shared/feedback'
import type { useOrder } from './useOrder'

// Dropping a pending review onto "doing" opens the same reason form as the inspector.
export const requestReturn = ref<number>()

export function useTaskDrag(
  groups: ComputedRef<Record<State, Task[]>>,
  order: ReturnType<typeof useOrder>,
) {
  const dragging = shallowRef<Task>()
  const landing = shallowRef<{ state: State; index: number }>()
  const canDrag = (item: Task) =>
    !offline.value && !board.value?.project.archived && (mine.value || item.assignee === user.value.id)
  const allowed = computed(() => {
    const item = dragging.value
    if (!item || offline.value) return []
    return permitted(item, user.value.id, board.value!.project)
  })
  const action = (state: State) => allowed.value.find((a) => transitions[a][1] === state)

  function start(event: DragEvent, item: Task) {
    if (!canDrag(item) || !event.dataTransfer) return event.preventDefault()
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('application/x-orbit-task', String(item.id))
    dragging.value = item
  }
  function clear() {
    dragging.value = undefined
    landing.value = undefined
  }
  function over(event: DragEvent, state: State) {
    const item = dragging.value
    if (!item || (item.state !== state && !action(state))) {
      landing.value = undefined
      return
    }
    event.preventDefault()
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'
    const lane = event.currentTarget as HTMLElement
    const card = (event.target as Element).closest<HTMLElement>('.card')
    const list = groups.value[state]
    let index = list.length
    if (card) {
      const rect = card.getBoundingClientRect()
      index = list.findIndex((t) => t.id === Number(card.dataset.taskId))
      if (event.clientY > rect.top + rect.height / 2) index++
    } else if (list.length) {
      const next = [...lane.querySelectorAll('.card')].findIndex(
        (element) => element.getBoundingClientRect().top >= event.clientY,
      )
      if (next !== -1) index = next
    }
    if (landing.value?.state !== state || landing.value.index !== index) landing.value = { state, index }
  }
  function leave(event: DragEvent) {
    if (!(event.currentTarget as HTMLElement).contains(event.relatedTarget as Node | null))
      landing.value = undefined
  }
  function drop(state: State) {
    const item = dragging.value
    const destination = landing.value
    const next = action(state)
    clear()
    if (!item || destination?.state !== state || !canDrag(item)) return
    const list = groups.value[state]
    if (item.state === state) {
      const from = list.findIndex((t) => t.id === item.id)
      if (from >= 0) order.move(item, list, destination.index - Number(from < destination.index))
    } else if (next === 'return') {
      requestReturn.value = item.id
      openTask(item.id)
    } else if (next) {
      const project = board.value!.project.id
      void attempt(async () => {
        await write('/tasks/' + item.id + '/actions', { action: next, version: item.version })
        const updated = task(item.id)
        if (
          board.value?.project.id === project &&
          updated?.state === state &&
          order.sort.value === 'manual' &&
          groups.value[state].some((t) => t.id === updated.id)
        )
          order.move(updated, groups.value[state], destination.index)
      })
    }
  }
  return { dragging, landing, action, canDrag, start, over, leave, drop, clear }
}
