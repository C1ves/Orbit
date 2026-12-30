import { ref } from 'vue'
import type { State, Task } from '@orbit/contracts'
import { user } from '../auth/session'
import { board } from '../projects/data'
// Sorting is a personal view preference. It never writes task state.
export function useOrder() {
  const storage = 'orbit-order:' + user.value.id + ':' + board.value!.project.id
  const sort = ref(localStorage.getItem(storage + ':sort') || 'manual')
  const order = ref<Record<string, number[]>>(JSON.parse(localStorage.getItem(storage) || '{}'))
  function arrange(key: State, tasks: Task[]) {
    if (sort.value === 'due') tasks.sort((a, b) => (a.due || 'z').localeCompare(b.due || 'z'))
    if (sort.value === 'manual' && order.value[key]) {
      const index = new Map(order.value[key].map((id, i) => [id, i]))
      tasks.sort((a, b) => (index.get(a.id) ?? -1) - (index.get(b.id) ?? -1))
    }
    return tasks
  }
  function choose(s: string) {
    sort.value = s
    localStorage.setItem(storage + ':sort', s)
  }
  function move(t: Task, list: Task[], index: number) {
    if (index < 0 || index >= list.length || list[index]?.id === t.id) return
    const ids = list.map((o) => o.id).filter((id) => id !== t.id)
    ids.splice(index, 0, t.id)
    // A personal reordering under a filter must keep the other members' tasks in place.
    const visible = new Set(ids)
    const all = arrange(
      t.state,
      board.value!.tasks.filter((item) => item.state === t.state),
    )
    let cursor = 0
    order.value[t.state] = all.map(({ id }) => (visible.has(id) ? ids[cursor++] : id))
    choose('manual')
    localStorage.setItem(storage, JSON.stringify(order.value))
  }
  return { sort, move, arrange, choose }
}
