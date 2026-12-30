import { states, type Hit } from '@orbit/contracts'

// One project, one assistant turn. A reference never triggers a database lookup.
type Reading = NonNullable<Hit['taskRead']>
type TaskRow = {
  id: number
  num: number
  title: string
  version: number
  state: keyof typeof states
  assigneeName: string | null
}
const prefix = '{{assignee:'

export class TurnSources {
  readonly hits: Hit[] = []
  private rows = new Map<number, Hit>()
  private pending = ''

  // A newer search hit invalidates the old reading until its details are read.
  add = (hit: Hit) => {
    const index = this.hits.findIndex(
      (s) =>
        s.kind === hit.kind &&
        s.id === hit.id &&
        s.source === hit.source &&
        (s.kind !== 'file' ||
          (s.revision === hit.revision &&
            s.file?.page === hit.file?.page &&
            s.file?.line === hit.file?.line)),
    )
    const prior = this.hits[index]
    if (prior) {
      if (prior.revision > hit.revision) return
      if (prior.revision === hit.revision && (prior.taskRead || !hit.taskRead)) return
    }
    const snippet =
      hit.kind === 'file' || (hit.kind === 'canvas' && hit.source) ? hit.snippet.trim().slice(0, 96) : ''
    const source = { ...hit, snippet }
    if (prior) this.hits[index] = source
    else this.hits.push(source)
    if (source.kind === 'task' && source.num != null) this.rows.set(source.num, source)
  }

  record(row: TaskRow, via: Reading['via']) {
    const { id, num, title, state, version, assigneeName } = row
    const status = states[state]
    const taskRead = { via, assigneeName, status }
    this.add({ kind: 'task', id, num, name: title, revision: version, snippet: '', taskRead })
    return { id, num, version, state, status, assigneeName, assigneeRef: prefix + num + '}}' }
  }

  render(text: string) {
    return text.replace(/\{\{assignee:(\d+)\}\}/g, (_, num) => {
      const reading = this.rows.get(Number(num))?.taskRead
      if (!reading) return '无法核实'
      reading.usedAssigneeRef = true
      return reading.assigneeName ?? '未分配'
    })
  }

  // Hold only a possible reference suffix, even if the provider splits every character.
  push(delta: string) {
    const text = this.pending + delta
    this.pending = ''
    const start = text.lastIndexOf('{{')
    if (start >= 0 && text.length - start <= prefix.length + 11) {
      const tail = text.slice(start)
      if (prefix.startsWith(tail) || /^\{\{assignee:\d{1,10}\}?$/.test(tail)) this.pending = tail
    }
    if (!this.pending && text.endsWith('{')) this.pending = '{'
    return this.render(text.slice(0, text.length - this.pending.length))
  }

  flush() {
    const tail = this.pending
    this.pending = ''
    return tail
  }
}
