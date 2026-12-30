import { tr } from '../i18n'
import { parser, GFM } from '@lezer/markdown'
import { EditorView, WidgetType, Decoration, type DecorationSet } from '@codemirror/view'
import { StateField, StateEffect, type Text, type Range } from '@codemirror/state'
import type { Task } from '@orbit/contracts'
import { board } from '../projects/data'
import { openTask } from '../projects/panels'

const md = parser.configure(GFM)
export function inLiteral(doc: Text, at: number) {
  for (let node = md.parse(doc.toString()).resolveInner(at, -1); node.parent; node = node.parent) {
    if (['FencedCode', 'CodeBlock', 'InlineCode', 'URL'].includes(node.name)) return true
  }
  return false
}
export type Section = { label: string; level: number; at: number; current: boolean }
const headingSyntax = new Set([
  'HeaderMark',
  'EmphasisMark',
  'StrikethroughMark',
  'CodeMark',
  'LinkMark',
  'LinkTitle',
  'LinkLabel',
])

// Read the same Markdown syntax as the editor, including fenced code. Only
// parse on demand while the outline is open. No anchors go into the document.
export function sections(source: string, caret: number) {
  const items: Section[] = []
  let current: Section | undefined
  md.parse(source).iterate({
    enter(node) {
      if (!node.name.startsWith('ATXHeading')) return
      const start = node.node.getChild('HeaderMark')?.to ?? node.from
      // Use visible text for the label, preserving inline code and bare URLs.
      let text = ''
      let position = node.from
      node.node.cursor().iterate((part) => {
        if (
          !headingSyntax.has(part.name) &&
          !(part.name === 'URL' && ['Link', 'Image'].includes(part.node.parent?.name ?? ''))
        )
          return
        text += source.slice(position, part.from)
        position = part.to
        return false
      })
      const label = (text + source.slice(position, node.to)).trim().replace(/\s+/g, ' ')
      if (!label) return false
      const item = {
        label,
        level: Number(node.name.at(-1)),
        at: start + Number(source[start] === ' '),
        current: false,
      }
      if (node.from <= caret) current = item
      items.push(item)
      return false
    },
  })
  if (current) current.current = true
  return items
}

function checked(tasks: Task[]) {
  return tasks.every((task) => task.state === 'done')
}

// The saved Markdown is also the source for Yjs anchors. Project the live
// checkboxes into the exported copy only, never back into the document.
export function exportMarkdown(doc: Text, refs: Map<number, Task[]>) {
  const source = doc.toString()
  if (!refs.size) return source
  const lines = source.split('\n')
  md.parse(source).iterate({
    enter(node) {
      if (node.name !== 'ListMark') return
      const index = doc.lineAt(node.from).number - 1
      const tasks = refs.get(index + 1)
      if (tasks?.length)
        lines[index] = lines[index].replace(
          /^(\s*[-+*]\s+\[)[ xX](\](?: |$))/,
          (_, start, end) => start + (checked(tasks) ? 'x' : ' ') + end,
        )
    },
  })
  return lines.join('\n')
}
class Marker extends WidgetType {
  value: string
  checked?: boolean
  taskId?: number
  constructor(value: string, checked?: boolean, taskId?: number) {
    super()
    this.value = value
    this.checked = checked
    this.taskId = taskId
  }
  eq(other: Marker) {
    return this.value === other.value && this.checked === other.checked && this.taskId === other.taskId
  }
  toDOM(view: EditorView) {
    if (this.checked === undefined) {
      const el = document.createElement('span')
      el.className = 'md-marker'
      el.textContent = this.value
      return el
    }
    const el = document.createElement('input')
    el.type = 'checkbox'
    el.checked = this.checked
    el.setAttribute('aria-label', this.taskId ? tr('查看关联任务') : tr('切换待办'))
    el.className = 'md-check'
    el.onmousedown = (e) => e.preventDefault()
    el.onclick = (e) => {
      if (this.taskId) {
        e.preventDefault()
        openTask(this.taskId)
        return
      }
      const start = view.posAtDOM(el)
      const line = view.state.doc.lineAt(start)
      const box = line.text.match(/^\s*[-+*]\s+\[([ xX])\]/)
      if (!box) {
        e.preventDefault()
        return
      }
      const at = line.from + box[0].length - 2
      view.dispatch({ changes: { from: at, to: at + 1, insert: el.checked ? 'x' : ' ' } })
      view.focus()
    }
    return el
  }
}
export const redraw = StateEffect.define<null>()
type Presentation = { decorations: DecorationSet; hidden: DecorationSet }
export function presentation(
  rich: () => boolean,
  links: () => Map<number, Task[]>,
  notes: () => { from: number; to: number; id: number }[],
  file: (href: string, label: string) => WidgetType | undefined,
) {
  function build(doc: Text): Presentation {
    const ranges: Range<Decoration>[] = [],
      hidden: Range<Decoration>[] = []
    if (!rich()) return { decorations: Decoration.none, hidden: Decoration.none }
    const refs = links()
    const source = doc.toString()
    const hide = (from: number, to: number, widget?: WidgetType) => {
      if (to > from) hidden.push(Decoration.replace({ widget, inclusive: false }).range(from, to))
    }
    const mark = (from: number, to: number, cls: string, attrs?: Record<string, string>) => {
      if (to > from) ranges.push(Decoration.mark({ class: cls, attributes: attrs }).range(from, to))
    }
    const style = (from: number, cls: string, attributes: Record<string, string> = {}) =>
      ranges.push(
        Decoration.line({ attributes: { class: cls, ...attributes } }).range(doc.lineAt(from).from),
      )
    const syntax = md.parse(source)
    syntax.iterate({
      enter(node) {
        const { name, from, to } = node
        const first = doc.lineAt(from)
        const space = (n: number) => n + Number(source[n] === ' ')
        if (name.startsWith('ATXHeading')) {
          const depth = name.at(-1)!
          style(from, 'md-heading md-h' + depth, { role: 'heading', 'aria-level': depth })
        }
        if (name === 'HeaderMark' || name === 'QuoteMark') hide(from, space(to))
        if (name === 'Blockquote')
          for (let n = first.number; n <= doc.lineAt(to).number; n++) style(doc.line(n).from, 'md-quote')
        if (name === 'ListMark') {
          const raw = source.slice(from, first.to)
          const box = raw.match(/^[-+*]\s+\[([ xX])\](?: |$)/)
          const tasks = refs.get(first.number)
          const done = box ? (tasks ? checked(tasks) : box[1] !== ' ') : undefined
          style(from, 'md-list' + (done ? ' md-checked' : ''))
          hide(
            from,
            box ? from + box[0].length : space(to),
            new Marker(to - from === 1 ? '•' : source.slice(from, to), done, tasks?.[0]?.id),
          )
        }
        if (name === 'EmphasisMark' || name === 'StrikethroughMark') hide(from, to)
        if (name === 'StrongEmphasis' || name === 'Emphasis' || name === 'Strikethrough')
          mark(from, to, 'md-' + name)
        if (name === 'InlineCode') {
          mark(from, to, 'md-inline-code')
        }
        if (name === 'CodeMark' && node.node.parent?.name === 'InlineCode') hide(from, to)
        if (
          name === 'URL' &&
          !['Link', 'Image', 'LinkReference'].includes(node.node.parent?.name || '')
        ) {
          const reference = file(source.slice(from, to), '')
          if (reference) hide(from, to, reference)
        }
        if (name === 'Link') {
          const url = node.node.getChild('URL'),
            end = node.node.getChildren('LinkMark')[1]
          if (url && end) {
            const href = source.slice(url.from, url.to)
            const reference = file(href, source.slice(from + 1, end.from))
            if (reference) {
              hide(from, to, reference)
              return false
            }
            if (/^https?:\/\//i.test(href)) {
              hide(from, from + 1)
              hide(end.from, to)
              mark(from + 1, end.from, 'md-link', { 'data-href': href, title: href })
              return false
            }
          }
        }
        if (name === 'FencedCode') {
          for (let n = first.number; n <= doc.lineAt(to).number; n++) {
            const line = doc.line(n)
            const match = line.text.match(/^\s*(?:`{3,}|~{3,})(.*)$/)
            style(line.from, 'md-code' + (match ? ' md-fence' : ''))
            if (match) hide(line.from, line.to, new Marker(match[1]))
          }
          return false
        }
        if (name === 'HorizontalRule') {
          style(from, 'md-divider')
          hide(from, to)
        }
        if (name === 'Table') {
          const cols = node.node.getChild('TableHeader')?.getChildren('TableCell').length || 1
          for (let n = first.number; n <= doc.lineAt(to).number; n++) {
            const row = doc.line(n)
            if (n === first.number + 1) {
              style(row.from, 'md-separator')
              hide(row.from, row.to)
              continue
            }
            style(row.from, 'md-row' + (n === first.number ? ' md-header' : ''), {
              style: '--columns:' + cols,
            })
          }
        }
        if (name === 'TableDelimiter' && node.node.parent?.name !== 'Table') hide(from, to)
        if (name === 'TableCell') mark(from, to, 'md-cell')
      },
    })
    for (const m of source.matchAll(/#(\d+)\b/g)) {
      const t = board.value?.tasks.find((t) => t.num === Number(m[1]))
      if (!t) continue
      const node = syntax.resolveInner(m.index + 1)
      if (!node.matchContext(['Link']) && !['CodeText', 'InlineCode', 'URL'].includes(node.name))
        mark(m.index, m.index + m[0].length, 'md-task', { 'data-task': String(t.id), title: t.title })
    }
    for (const n of notes())
      if (n.to <= doc.length) mark(n.from, n.to, 'md-note', { 'data-note': String(n.id) })
    return {
      decorations: Decoration.set([...ranges, ...hidden], true),
      hidden: Decoration.set(hidden, true),
    }
  }
  return StateField.define<Presentation>({
    create: (s) => build(s.doc),
    update: (v, tr) => (tr.docChanged || tr.effects.some((e) => e.is(redraw)) ? build(tr.newDoc) : v),
    provide: (f) => [
      EditorView.decorations.from(f, (x) => x.decorations),
      EditorView.atomicRanges.of((view) => view.state.field(f).hidden),
    ],
  })
}

export const blocks = [
  ['段落', ''],
  ['一级标题', '# '],
  ['二级标题', '## '],
  ['三级标题', '### '],
  ['无序列表', '- '],
  ['有序列表', '1. '],
  ['待办', '- [ ] '],
  ['引用', '> '],
  ['代码块', '```\n\n```'],
  ['表格', '| 项目 | 说明 |\n| --- | --- |\n| 内容 | 详情 |'],
  ['分隔线', '---\n'],
  ['引用任务', ''],
  ['上传附件', ''],
  ['插入共享文件', ''],
]
