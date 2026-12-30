import { tr } from '../i18n'
import MarkdownIt from 'markdown-it'
import DOMPurify from 'dompurify'
import type { Task } from '@orbit/contracts'
import { board } from '../projects/data'
import { label } from './anchors'
const md = new MarkdownIt({ html: false, breaks: true })
// No remote images or embedded HTML in collaborative previews.
md.disable('image')
export function render(source: string, refs: Map<number, Task[]>) {
  const tokens = md.parse(source, {})
  for (const token of tokens) {
    if (token.type !== 'inline' || !token.children) continue
    let line = token.map ? token.map[0] + 1 : 0
    const badges = () => {
      const tasks = refs.get(line) || []
      return tasks
        .map(
          (t) =>
            '<button class="reference badge ' +
            t.state +
            '" data-task="' +
            t.id +
            '">' +
            label(t) +
            '</button>',
        )
        .join('')
    }
    let html = ''
    for (const child of token.children) {
      if (child.type === 'softbreak' || child.type === 'hardbreak') {
        html += badges()
        line++
      }
      if (child.type === 'text' && /^\[[ xX]\] /.test(child.content)) {
        const items = refs.get(line)
        const done = items ? items.every((t) => t.state === 'done') : child.content[1] !== ' '
        child.content = (done ? '☑ ' : '☐ ') + child.content.slice(4)
      }
      const fragment = md.renderer.render([child], md.options, {})
      html +=
        child.type === 'text'
          ? fragment.replace(/#(\d+)\b/g, (match, num) => {
              const task = board.value?.tasks.find((t) => t.num === Number(num))
              return task
                ? '<button class="task-number" data-task="' + task.id + '">' + match + '</button>'
                : tr('<span class="muted" title="任务不可用">') + match + '</span>'
            })
          : fragment
    }
    token.type = 'html_inline'
    token.content = html + badges()
  }
  return DOMPurify.sanitize(md.renderer.render(tokens, md.options, {}))
}
