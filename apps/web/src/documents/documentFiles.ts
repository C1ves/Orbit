import { tr } from '../i18n'
import { WidgetType, type EditorView } from '@codemirror/view'
import { fileLink, type FileEntry, type FilePlace } from '@orbit/contracts'
import { localPath } from '../routeHistory'

// Only turn links produced by this project's file library into in-app previews.
// A URL on another origin with a matching fragment is still an external link.
export function fileTarget(href: string, project: number): FilePlace | undefined {
  if (!href.includes('/files?file=') && !href.includes('/file/')) return
  if (!/^(?:#\/|\/p\/|https?:\/\/)/i.test(href)) return
  let url: URL
  try {
    url = new URL(href, location.origin)
  } catch {
    return
  }
  if (url.origin !== location.origin || url.username || url.password) return
  if (
    url.hash
      ? url.pathname !== '/' || url.search || !url.hash.startsWith('#/')
      : !url.pathname.startsWith('/p/')
  )
    return
  const path = localPath(url.pathname + url.search + url.hash)
  const match = path.match(/^\/(\d+)\/files\?file=(\d+)(?:&v=(\d+))?(?:&page=(\d+))?(?:&line=(\d+))?$/)
  if (!match || Number(match[1]) !== project) return
  const target: FilePlace = { file: Number(match[2]) }
  if (match[3]) target.version = Number(match[3])
  if (match[4]) target.page = Number(match[4])
  if (match[5]) target.line = Number(match[5])
  if (Object.values(target).every((n) => Number.isSafeInteger(n) && n > 0)) return target
}

const special = /[\\[\]<>|*_\x60~]/g
export function insertAttachments(
  view: EditorView,
  at: number,
  project: number,
  files: { file: number; name: string }[],
) {
  const links = files.map(
    ({ file, name }) => '[' + name.replace(special, '\\$&') + '](' + fileLink(project, { file }) + ')',
  )
  const { doc, selection } = view.state
  const before = at > 0 && /\S/.test(doc.sliceString(at - 1, at)) ? ' ' : ''
  const after = at < doc.length && /\S/.test(doc.sliceString(at, at + 1)) ? ' ' : ''
  const insert = before + links.join(' ') + after
  // A completed transfer must not steal the caret from a later edit.
  const follow = selection.main.empty && selection.main.head === at
  view.dispatch({
    changes: { from: at, insert },
    selection: follow ? { anchor: at + insert.length } : undefined,
    scrollIntoView: follow && view.hasFocus,
  })
}

export function insertFile(view: EditorView, from: number, to: number, href: string, name: string) {
  const selected = view.state.sliceDoc(from, to)
  const suffix = '](' + href + ')'
  // Never replace the selected Y.Text items. Tasks, comments and other
  // collaborators can still be anchored to them after the link is inserted.
  const alias = selected.trim() && !/[\r\n]|\]\(/.test(selected)
  const at = alias ? from : to
  // A '!' immediately before '[' would turn the link into an image.
  const separate = (selected.trim() && !alias) || (at > 0 && view.state.sliceDoc(at - 1, at) === '!')
  const prefix = separate ? ' [' : '['
  if (alias) {
    const escapes = Array.from(selected.matchAll(special), (m) => ({
      from: from + m.index,
      insert: '\\',
    }))
    view.dispatch({
      changes: [{ from, insert: prefix }, ...escapes, { from: to, insert: suffix }],
      selection: { anchor: to + prefix.length + escapes.length + suffix.length },
      scrollIntoView: true,
    })
  } else {
    // A block selection or an existing link cannot be nested in a Markdown label.
    const insert = prefix + name.replace(special, '\\$&') + suffix
    view.dispatch({
      changes: { from: to, insert },
      selection: { anchor: to + insert.length },
      scrollIntoView: true,
    })
  }
}

export class FileReference extends WidgetType {
  target: FilePlace
  label: string
  name: string
  status: string
  detail: string
  open: (target: FilePlace) => void

  constructor(
    target: FilePlace,
    label: string,
    entry: FileEntry | undefined,
    ready: boolean,
    open: (target: FilePlace) => void,
  ) {
    super()
    this.target = target
    this.label = label.replace(/\\([\\[\]<>|*_\x60~])/g, '$1')
    this.name = entry?.name || ''
    this.open = open
    this.status = entry?.trashed
      ? 'trashed'
      : !ready
        ? 'loading'
        : !entry || entry.kind === 'folder'
          ? 'missing'
          : 'ready'
    const version = target.version ? tr('固定版本') : entry?.number ? 'v' + entry.number : ''
    const location = target.page
      ? tr('第 {0} 页', target.page)
      : target.line
        ? tr('第 {0} 行', target.line)
        : ''
    this.detail =
      this.status === 'trashed'
        ? tr('已移至回收站')
        : this.status === 'missing'
          ? tr('文件不可用')
          : [version, location].filter(Boolean).join(' · ')
  }

  eq(other: FileReference) {
    return (
      this.label === other.label &&
      this.name === other.name &&
      this.status === other.status &&
      this.detail === other.detail &&
      this.target.file === other.target.file &&
      this.target.version === other.target.version &&
      this.target.page === other.target.page &&
      this.target.line === other.target.line
    )
  }

  toDOM() {
    const el = document.createElement('button')
    el.type = 'button'
    el.className = 'md-file'
    el.dataset.file = String(this.target.file)
    if (this.target.version) el.dataset.version = String(this.target.version)
    el.dataset.status = this.status
    const label = document.createElement('span')
    label.textContent = this.label || this.name || tr('共享文件')
    el.append(label)
    el.title = [this.name || label.textContent, this.detail].filter(Boolean).join(' · ')
    if (this.detail) {
      const detail = document.createElement('span')
      detail.textContent = this.detail
      el.append(detail)
    }
    el.onmousedown = (event) => event.preventDefault()
    el.onclick = (event) => {
      event.stopPropagation()
      this.open(this.target)
    }
    return el
  }
}
