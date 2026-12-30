import * as Y from 'yjs'
import { WidgetType, Decoration, EditorView } from '@codemirror/view'
import { Compartment } from '@codemirror/state'
import { states } from '../labels'
import { type Task } from '@orbit/contracts'
import { openTask } from '../projects/panels'
import { board, task } from '../projects/data'
// A source names a Y.Text item. Round-trip to reject deleted items that
// Yjs resolves to the nearest surviving character.
export function anchor(text: Y.Text, index: number) {
  const item = Y.createRelativePositionFromTypeIndex(text, index).item
  return item ? 'd-' + item.client + '-' + item.clock : ''
}
export function position(text: Y.Text, key: string) {
  const [, client, clock] = key.split('-')
  if (!client || !clock) return
  const pos = Y.createAbsolutePositionFromRelativePosition(
    Y.createRelativePositionFromJSON({
      tname: 'source',
      item: { client: Number(client), clock: Number(clock) },
    }),
    text.doc!,
  )
  if (pos && pos.type === text && anchor(text, pos.index) === key) return pos.index
}
export const label = (t: Task) => (t.state === 'done' ? '✓ ' : '') + '#' + t.num + ' ' + states[t.state]
export function references(text: Y.Text, id: number) {
  const refs = new Map<number, Task[]>()
  const src = text.toString()
  for (const l of board.value!.links) {
    if (l.resource !== id) continue
    const index = position(text, l.source),
      t = task(l.task)
    if (index === undefined || !t) continue
    const line = src.slice(0, index).split('\n').length
    refs.set(line, [...(refs.get(line) || []), t])
  }
  return refs
}
class Badge extends WidgetType {
  task: Task
  constructor(t: Task) {
    super()
    this.task = t
  }
  eq(other: Badge) {
    return this.task.id === other.task.id && this.task.version === other.task.version
  }
  toDOM() {
    const el = document.createElement('button')
    el.className = 'reference badge ' + this.task.state
    el.textContent = label(this.task)
    el.onclick = () => openTask(this.task.id)
    return el
  }
}
export const badges = new Compartment()
export function decorate(view: EditorView, refs: Map<number, Task[]>) {
  const items = [...refs].flatMap(([n, tasks]) =>
    n > view.state.doc.lines
      ? []
      : tasks.map((t) =>
          Decoration.widget({ widget: new Badge(t), side: 1 }).range(view.state.doc.line(n).to),
        ),
  )
  view.dispatch({ effects: badges.reconfigure(EditorView.decorations.of(Decoration.set(items, true))) })
}
