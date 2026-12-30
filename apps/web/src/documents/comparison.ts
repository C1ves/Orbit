import { diffArrays, diffChars } from 'diff'
import { parser, GFM } from '@lezer/markdown'
import { render } from './preview'

const markdown = parser.configure(GFM)
// Compare complete blocks. A table, list, fenced code block or quotation must
// still be interpreted as a unit when the middle of it has changed.
function blocks(source: string) {
  const out: string[] = []
  let end = 0
  for (let node = markdown.parse(source).topNode.firstChild; node; node = node.nextSibling) {
    // Blank lines are insignificant to a block unless they belong to its syntax.
    if (source.slice(end, node.from).trim()) out.push(source.slice(end, node.from))
    out.push(source.slice(node.from, node.to))
    end = node.to
  }
  if (source.slice(end).trim()) out.push(source.slice(end))
  return out
}
type Highlight = { from: number; to: number }
function decorate(fragment: HTMLDivElement, ranges: Highlight[], tag: 'ins' | 'del') {
  const walker = document.createTreeWalker(fragment, NodeFilter.SHOW_TEXT)
  const texts: Text[] = []
  while (walker.nextNode()) texts.push(walker.currentNode as Text)
  let start = 0,
    i = 0
  for (const text of texts) {
    const end = start + text.length
    while (i < ranges.length && ranges[i].to <= start) i++
    const result = document.createDocumentFragment()
    let n = 0
    for (let j = i; j < ranges.length && ranges[j].from < end; j++) {
      const a = Math.max(0, ranges[j].from - start),
        b = Math.min(text.length, ranges[j].to - start)
      if (a >= b || (!text.data.slice(a, b).trim() && !text.parentElement?.closest('pre'))) continue
      const mark = document.createElement(tag)
      mark.textContent = text.data.slice(a, b)
      result.append(text.data.slice(n, a), mark)
      n = b
    }
    if (n) {
      result.append(text.data.slice(n))
      text.replaceWith(result)
    }
    start = end
  }
  return fragment.innerHTML
}
function fragment(value: string, source: boolean) {
  const el = document.createElement('div')
  if (source) {
    const pre = document.createElement('pre')
    pre.textContent = value
    el.appendChild(pre)
  } else {
    el.innerHTML = render(value, new Map()).trim()
    for (const li of el.querySelectorAll('li')) {
      const child = li.firstChild
      if (child instanceof Text && /^[☑☐] /.test(child.data)) {
        const icon = document.createElement('span')
        icon.className = 'check-symbol'
        icon.textContent = child.data[0]
        child.deleteData(0, 2)
        li.prepend(icon)
      }
    }
    // Previews are read-only. Never follow a document action from a version.
    for (const link of el.querySelectorAll('a,button')) {
      const span = document.createElement('span')
      span.className = 'doc-link'
      span.textContent = link.textContent
      link.replaceWith(span)
    }
  }
  return el
}
// Number every logical line, including blank lines and wrapped replacements.
function lines(value: string, first: number) {
  const el = document.createElement('div')
  for (const [i, line] of value.split('\n').entries()) {
    const pre = document.createElement('pre')
    pre.dataset.line = String(first + i)
    pre.textContent = line
    el.append(pre)
    el.append('\n')
  }
  return el
}
function highlighted(old: string, current: string, source: boolean, oldLine: number, newLine: number) {
  let a = source ? lines(old, oldLine) : fragment(old, false),
    b = source ? lines(current, newLine) : fragment(current, false)
  const syntaxOnly = !source && a.textContent === b.textContent && old !== current
  if (syntaxOnly) {
    a = fragment(old, true)
    b = fragment(current, true)
  }
  if (!old || !current) return { old: a.innerHTML, current: b.innerHTML, syntaxOnly }
  const del: Highlight[] = [],
    ins: Highlight[] = []
  let left = 0,
    right = 0
  const changes = diffChars(a.textContent || '', b.textContent || '', { timeout: 25 }) || [
    { removed: true, added: false, value: a.textContent || '' },
    { added: true, removed: false, value: b.textContent || '' },
  ]
  for (const c of changes) {
    const n = c.value.length
    if (c.removed) del.push({ from: left, to: left + n })
    if (c.added) ins.push({ from: right, to: right + n })
    if (!c.added) left += n
    if (!c.removed) right += n
  }
  return { old: decorate(a, del, 'del'), current: decorate(b, ins, 'ins'), syntaxOnly }
}
export function comparison(before: string, after: string, raw: boolean) {
  let left = blocks(before),
    right = blocks(after)
  // Show source for whitespace-only edits instead of claiming that nothing changed.
  const source =
    raw || (before !== after && left.length === right.length && left.every((v, i) => v === right[i]))
  if (source) {
    left = before.split('\n')
    right = after.split('\n')
  }
  const chunks = diffArrays(left, right, { timeout: 100 }) || [
    { removed: true, added: false, value: left },
    { added: true, removed: false, value: right },
  ]
  const rows = []
  let index = 0,
    oldLine = 1,
    newLine = 1
  for (let i = 0; i < chunks.length; i++) {
    const chunk = chunks[i]
    if (!chunk.removed && !chunk.added) {
      for (const value of chunk.value) {
        const leftNumber = oldLine++,
          rightNumber = newLine++
        let cached: string | undefined
        rows.push({
          get old() {
            return (cached ??= (source ? lines(value, leftNumber) : fragment(value, false)).innerHTML)
          },
          get current() {
            return source && leftNumber !== rightNumber ? lines(value, rightNumber).innerHTML : this.old
          },
          index: -1,
          syntaxOnly: false,
        })
      }
      continue
    }
    const next = chunks[i + 1]
    const replacement = chunk.removed && next?.added ? chunks[++i].value : []
    const a = chunk.removed ? chunk.value : [],
      b = chunk.added ? chunk.value : replacement
    // Keep consecutive changes together for navigation and side-by-side alignment.
    const separator = source ? '\n' : '\n\n'
    const result = highlighted(a.join(separator), b.join(separator), source, oldLine, newLine)
    rows.push({
      ...result,
      old: a.length ? result.old : '',
      current: b.length ? result.current : '',
      index: index++,
    })
    oldLine += a.length
    newLine += b.length
  }
  return { rows, source, count: index }
}

// Preserve the immediate context around each edit. The keys stay stable
// while the reader opens a single folded region or moves between changes.
export function contextualRows(diff: ReturnType<typeof comparison>, expanded: Set<number>) {
  const rows = diff.rows,
    result = []
  const context = diff.source ? 3 : 1
  for (let i = 0; i < rows.length;) {
    let end = i
    while (end < rows.length && rows[end].index === -1) end++
    const from = i === 0 ? i : i + context,
      to = end === rows.length ? end : end - context
    const fold = diff.count > 0 && to - from >= 3
    for (let j = i; j < end; j++) {
      if (fold && j === from) {
        result.push({ start: j, hidden: to - from })
        if (!expanded.has(from)) {
          j = to - 1
          continue
        }
      }
      result.push({ start: j, hidden: 0, row: rows[j] })
    }
    if (end < rows.length) result.push({ start: end, hidden: 0, row: rows[end] })
    i = end + 1
  }
  return result
}
