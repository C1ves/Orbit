<script setup lang="ts">
import { locale, tr } from '../i18n'

import { randomUUID } from '../shared/browser'
import { useRoute, useRouter } from 'vue-router'
import { archived } from '../projects/data'
import { computed, onMounted, onBeforeUnmount, ref, watch, watchEffect, nextTick } from 'vue'
import * as Y from 'yjs'
import { user } from '../auth/session'
import { Compartment, EditorState as ReadState } from '@codemirror/state'
import { EditorView, keymap } from '@codemirror/view'
import { defaultKeymap } from '@codemirror/commands'
import {
  insertNewlineContinueMarkup,
  insertNewlineContinueMarkupCommand,
  deleteMarkupBackward,
  markdown,
} from '@codemirror/lang-markdown'
import { yCollab, yUndoManagerKeymap } from 'y-codemirror.next'
import {
  Bold,
  Italic,
  Link2,
  Paperclip,
  Upload,
  SquareCheck,
  Sparkles,
  MessageCircle,
  FileText,
  Check,
  ArrowUpRight,
  Pilcrow,
  Heading1,
  Heading2,
  Heading3,
  List,
  ListOrdered,
  ListChecks,
  Quote,
  CodeXml,
  Table2,
  Minus,
} from '@lucide/vue'
import { fileLink, type FilePlace, type Selection } from '@orbit/contracts'
import { anchor, position, references, decorate, badges } from './anchors'
import { presentation, blocks, redraw, exportMarkdown, inLiteral, sections } from './liveMarkdown'
import { FileReference, fileTarget, insertAttachments, insertFile } from './documentFiles'
import { useLibrary } from '../files/library'
import { useChat } from '../assistant/chat'
import { useDocumentPopup } from './useDocumentPopup'
import { updateTask, board, linked, write, task, resource, project, who } from '../projects/data'
import { openTask, locate, ask, taskForm, panel } from '../projects/panels'
import { errorMessage, say, dateTime } from '../shared/feedback'
import { api } from '../shared/api'
import { press } from '../shared/press'
import { stepTools } from '../editors/toolNavigation'
import Dialog from '../shared/Dialog.vue'
import VersionHistory from './VersionHistory.vue'
import type { Room, Peer } from '../editors/useRoom'
import './document.css'
const { room, id } = defineProps<{ room: Room; id: number }>()
const currentRoute = useRoute(),
  historyRouter = useRouter()
const edition = computed(() => Number(currentRoute.query.version) || undefined)
const text = room.doc.getText('source')
const lib = useLibrary()
const { canChat } = useChat()
const root = ref<HTMLElement>(),
  host = ref<HTMLElement>(),
  raw = ref(false),
  historyOpen = ref(false)
const source = ref(text.toString()),
  selection = ref<Selection[]>([])
const storage = 'orbit-doc:' + user.value.id + ':' + board.value!.project.id + ':' + id
const prefs = JSON.parse(localStorage.getItem(storage) || '{}')
const showPicker = ref(false),
  find = ref(''),
  busy = ref(false)
const refs = computed(() => {
  void source.value
  return references(text, id)
})
const current = computed(() => selection.value[0] && linked(id, selection.value[0].source))
const undoManager = new Y.UndoManager(text)
let view: EditorView
const languageAttributes = new Compartment()
const editorLabels = () =>
  EditorView.contentAttributes.of({
    'aria-readonly': String(archived.value),
    'aria-label': tr('文档正文'),
    ...(!archived.value && { 'aria-placeholder': tr('开始写作，输入 / 插入内容') }),
    'aria-multiline': 'true',
    role: 'textbox',
  })
watch(locale, () => {
  if (!view) return
  picked.value = 0
  view.dispatch({ effects: [languageAttributes.reconfigure(editorLabels()), redraw.of(null)] })
})
const { popup, arrange } = useDocumentPopup(root, () => view)
const picked = ref(0),
  slash = ref<string>(),
  dismissed = ref(false)
const blockIcons: Record<string, typeof Pilcrow> = {
  段落: Pilcrow,
  一级标题: Heading1,
  二级标题: Heading2,
  三级标题: Heading3,
  无序列表: List,
  有序列表: ListOrdered,
  待办: ListChecks,
  引用: Quote,
  代码块: CodeXml,
  表格: Table2,
  分隔线: Minus,
  引用任务: SquareCheck,
  插入共享文件: Paperclip,
  上传附件: Upload,
}
const filtered = computed(() =>
  blocks.filter(([label]) =>
    tr(label)
      .toLowerCase()
      .includes(slash.value?.toLowerCase() || ''),
  ),
)
const url = ref(''),
  linking = ref(false)
type Reply = { id: number; author: number; body: string; created: string }
type Note = Reply & {
  start_key: string
  end_key: string
  quote: string
  resolved: boolean
  replies: Reply[]
}
const notes = ref<Note[]>([]),
  noteId = ref(0),
  notesOpen = ref(false),
  writing = ref(false),
  noteError = ref(''),
  noteBusy = ref(false)
const notePath = project.value + '/resources/' + id + '/notes'
const pending = ref({ start: '', end: '', quote: '' }),
  drafts = ref<Record<number, string>>({})
const note = computed(() => notes.value.find((n) => n.id === noteId.value))
function span(n: Note) {
  const from = position(text, n.start_key),
    to = position(text, n.end_key)
  return from !== undefined && to !== undefined && to >= from
    ? { from, to: to + 1, id: n.id }
    : undefined
}
let noteFetch = 0
async function loadNotes() {
  const ticket = ++noteFetch
  try {
    const result = await api<Note[]>(notePath)
    if (ticket === noteFetch && host.value) {
      notes.value = result
      view.dispatch({ effects: redraw.of(null) })
    }
  } catch (e) {
    noteError.value = errorMessage(e)
  }
}
function openNote(n = 0, start = false) {
  noteId.value = n
  writing.value = start
  if (start) {
    const { from, to } = view.state.selection.main
    pending.value = {
      start: anchor(text, from),
      end: anchor(text, to - 1),
      quote: view.state.sliceDoc(from, to),
    }
  }
  notesOpen.value = true
  noteError.value = ''
}
async function postNote(resolve = false) {
  if (noteBusy.value) return
  noteBusy.value = true
  noteError.value = ''
  try {
    await room.waitForSync()
    const body = drafts.value[noteId.value]
    const action = writing.value
      ? { action: 'start', ...pending.value, body }
      : resolve
        ? { action: 'resolve', resolved: !note.value?.resolved }
        : { action: 'reply', body }
    const result = await api(notePath, { key: randomUUID(), thread: noteId.value, ...action })
    delete drafts.value[noteId.value]
    if (writing.value) noteId.value = result.id
    writing.value = false
    await loadNotes()
  } catch (e) {
    noteError.value = errorMessage(e)
  } finally {
    noteBusy.value = false
  }
}
function locateNote(n: Note) {
  const range = span(n)
  if (!range) {
    say(tr('原选区已移除，讨论仍保留'))
    return
  }
  notesOpen.value = false
  nextTick(() => selectRange(range.from, range.to))
}
const rich = presentation(
  () => !raw.value,
  () => refs.value,
  () =>
    notes.value.flatMap((n) => {
      const range = span(n)
      return range && !n.resolved ? [range] : []
    }),
  (href, label) => {
    const target = fileTarget(href, lib.p)
    if (target)
      return new FileReference(target, label, lib.entry(target.file), lib.ready.value, lib.preview)
  },
)
watch(lib.entries, () => {
  if (host.value && !raw.value && /\/(?:files\?file=|file\/)/.test(source.value))
    view.dispatch({ effects: redraw.of(null) })
})
function selectionChanged() {
  const { from, to } = view.state.selection.main
  const parts: Selection[] = []
  if (from !== to) {
    let next = from
    const add = (end: number) => {
      if (next >= end) return
      for (const value of view.state.sliceDoc(next, end).split('\n')) {
        const key = value.trim() && anchor(text, next + value.search(/\S/))
        if (key) parts.push({ source: key, resource: id, text: value })
        next += value.length + 1
      }
    }
    // The editor replaces formatting syntax and URLs. Those invisible bytes
    // must never be included in the attachments sent to Pi.
    view.state.field(rich).hidden.between(from, to, (a, b) => {
      add(Math.min(a, to))
      next = Math.max(next, b)
    })
    add(to)
  }
  selection.value = parts
  arrange()
}
const keyboardEntry = ref(false)
const editing = ref(false)
let resumeEditing = false
function rememberFocus(event: PointerEvent) {
  keyboardEntry.value = false
  if (!panel.value) resumeEditing = view.hasFocus && !!(event.target as Element)?.closest('.ai')
}
function trackTab(event: KeyboardEvent) {
  keyboardEntry.value = event.key === 'Tab'
}
function focusSelection(event: KeyboardEvent) {
  if (event.isComposing || event.defaultPrevented || !popup.value?.matches('.selection-menu')) return
  event.preventDefault()
  popup.value.querySelector('button')?.focus({ preventScroll: true })
}
function dismissPopup() {
  dismissed.value = true
  slash.value = undefined
  view.focus()
}
watch(panel, (open, previous) => {
  if (open) historyOpen.value = false
  if (previous === 'assistant' && !open && resumeEditing && !locate.value) {
    resumeEditing = false
    nextTick(() => {
      if (host.value) view.focus()
    })
  }
  nextTick(arrange)
})
function changed() {
  source.value = text.toString()
  nextTick(() => {
    if (!host.value) return
    decorate(view, refs.value)
    view.dispatch({ effects: redraw.of(null) })
    selectionChanged()
  })
}
watch(board, () => {
  changed()
  void loadNotes()
})
function selectRange(from: number, to = from) {
  view.dispatch({
    selection: { anchor: from, head: to },
    effects: EditorView.scrollIntoView(from, { y: 'center' }),
  })
  view.focus()
}
function follow(peer: Peer) {
  const cursor = peer.cursor?.head
  const target =
    cursor &&
    Y.createAbsolutePositionFromRelativePosition(Y.createRelativePositionFromJSON(cursor), room.doc)
  if (!target || target.type !== text) {
    say(tr('对方尚未在正文定位'))
    return
  }
  historyOpen.value = false
  view.dispatch({ effects: EditorView.scrollIntoView(target.index, { y: 'center' }) })
  requestAnimationFrame(() =>
    host.value?.querySelectorAll('.cm-ySelectionInfo').forEach((el) => {
      if (el.textContent === peer.user.name) {
        el.classList.add('peer-focus')
        window.setTimeout(() => el.classList.remove('peer-focus'), 2200)
      }
    }),
  )
}
function jump() {
  if (locate.value?.resource !== id || !view) return
  const index = position(text, locate.value.source)
  locate.value = undefined
  if (index === undefined) {
    say(tr('来源已移除'))
    return
  }
  historyOpen.value = false
  nextTick(() => {
    const line = view.state.doc.lineAt(index)
    selectRange(line.from, line.to)
  })
}
watch(locate, jump)
const continueList = insertNewlineContinueMarkupCommand({ nonTightLists: false })
function runBlock([label, source]: string[]) {
  const insert = tr(source)
  const end = view.state.selection.main.head
  const start = end - 1 - (slash.value?.length || 0)
  if (start < 0 || view.state.sliceDoc(start, end) !== '/' + (slash.value || '')) return
  slash.value = undefined
  const doc = view.state.doc
  const line = doc.lineAt(start)
  // A list can leave indentation before the slash. Multiline blocks need
  // their own paragraph, otherwise GFM parses the first row as code.
  const standalone = label === '表格' || label === '代码块' || label === '分隔线'
  const from = standalone && !doc.sliceString(line.from, start).trim() ? line.from : start
  const before =
    standalone && from === line.from && line.number > 1 && doc.line(line.number - 1).text.trim()
      ? '\n'
      : ''
  const after =
    standalone && (end < line.to || (line.number < doc.lines && doc.line(line.number + 1).text.trim()))
      ? '\n'
      : ''
  const pos = from + before.length
  const offset = label === '代码块' ? 4 : label === '表格' ? 2 : insert.length
  view.dispatch({
    changes: { from, to: end, insert: before + insert + after },
    selection: {
      anchor: pos + offset,
      head: pos + (label === '表格' ? insert.indexOf(' |', 2) : offset),
    },
    scrollIntoView: true,
  })
  view.focus()
  if (label === '引用任务') openPicker()
  if (label === '插入共享文件') void pickFile()
  if (label === '上传附件') uploadAttachments()
}
function detectBlock() {
  if (view.composing || raw.value) return
  const { head, empty } = view.state.selection.main
  const before = view.state.sliceDoc(view.state.doc.lineAt(head).from, head)
  const match = empty && before.match(/^\s*\/([^\s/]{0,12})$/)
  slash.value = match ? match[1] : undefined
  picked.value = 0
  arrange()
}
let referenceTop = false
undoManager.on('stack-item-added', () => {
  referenceTop = false
})
function undoLocal() {
  if (referenceTop && last.value) void undoInsert()
  else undoManager.undo()
}
function preserveComposition(e: KeyboardEvent) {
  if (e.isComposing || e.keyCode === 229) e.stopImmediatePropagation()
}
function commandKey(e: KeyboardEvent) {
  if (e.isComposing || view.composing || e.keyCode === 229) return false
  if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'z') {
    if (e.shiftKey) undoManager.redo()
    else undoLocal()
    return true
  }
  if (e.key === 'Escape') {
    if (slash.value !== undefined) {
      slash.value = undefined
      return true
    }
    if (selection.value.length && !dismissed.value) {
      dismissed.value = true
      return true
    }
  }
  if (slash.value === undefined || !filtered.value.length) return false
  if (e.key === 'Enter') {
    runBlock(filtered.value[picked.value])
    return true
  }
  if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
    const n = filtered.value.length
    picked.value = (picked.value + n + (e.key === 'ArrowUp' ? -1 : 1)) % n
    nextTick(() =>
      root.value
        ?.querySelector('.block-menu [aria-selected=true]')
        ?.scrollIntoView({ block: 'nearest' }),
    )
    return true
  }
  return false
}
onMounted(() => {
  view = new EditorView({
    parent: host.value,
    doc: text.toString(),
    extensions: [
      ReadState.readOnly.of(archived.value),
      EditorView.editable.of(!archived.value),
      languageAttributes.of(editorLabels()),
      EditorView.lineWrapping,
      EditorView.domEventHandlers({
        focus() {
          editing.value = true
        },
        blur() {
          editing.value = false
        },
        keydown: archived.value ? () => false : commandKey,
        paste(event) {
          const files = event.clipboardData?.files
          if (files?.length) {
            event.preventDefault()
            uploadAttachments(files)
            return true
          }
          if (archived.value || raw.value || view.composing) return false
          const href = event.clipboardData?.getData('text/plain').trim()
          const target = href && fileTarget(href, lib.p)
          if (!target) return false
          const { from, to } = view.state.selection.main
          if (inLiteral(view.state.doc, from)) return false
          event.preventDefault()
          linkFile(target, from, to)
          return true
        },
        compositionstart() {
          composing.value = true
        },
        compositionend() {
          requestAnimationFrame(() => {
            if (host.value) {
              composing.value = false
              detectBlock()
              selectionChanged()
            }
          })
        },
      }),
      archived.value
        ? []
        : keymap.of([
            ...yUndoManagerKeymap,
            {
              key: 'Enter',
              run: (v) => !v.composing && (raw.value ? insertNewlineContinueMarkup(v) : continueList(v)),
            },
            { key: 'Backspace', run: deleteMarkupBackward },
            {
              key: 'Mod-b',
              run: () => {
                format('**', '**')
                return true
              },
            },
            {
              key: 'Mod-i',
              run: () => {
                format('*', '*')
                return true
              },
            },
            ...defaultKeymap,
          ]),
      markdown({ addKeymap: false }),
      rich,
      badges.of([]),
      yCollab(text, room.provider.awareness, { undoManager }),
      EditorView.updateListener.of((u) => {
        if (u.selectionSet || u.docChanged)
          queueMicrotask(() => {
            if (!host.value || view.composing) return
            dismissed.value = false
            selectionChanged()
            if (u.transactions.some((tr) => tr.isUserEvent('input') || tr.isUserEvent('delete')))
              detectBlock()
            else if (u.selectionSet) slash.value = undefined
          })
      }),
    ],
  })
  // Keep the native IME default action, but bypass all editor keymaps while
  // a candidate is being accepted (including the first composition event).
  view.contentDOM.addEventListener('keydown', preserveComposition, true)
  text.observe(changed)
  watchEffect(insertUploaded, { flush: 'post' })
  document.addEventListener('pointerdown', rememberFocus, true)
  document.addEventListener('keydown', trackTab, true)
  changed()
  void loadNotes()
  if (prefs.pos && !locate.value) {
    const at = position(text, prefs.pos) ?? Math.min(prefs.head || 0, text.length)
    const begin = prefs.start ? position(text, prefs.start) : undefined
    view.dispatch({ selection: { anchor: begin ?? at, head: at } })
    requestAnimationFrame(() => {
      if (host.value) view.scrollDOM.scrollTop = prefs.scroll || 0
    })
  }
  jump()
})
onBeforeUnmount(() => {
  const { head, anchor: start } = view.state.selection.main
  localStorage.setItem(
    storage,
    JSON.stringify({
      pos: anchor(text, head) || 'end',
      start: anchor(text, start),
      head,
      scroll: view.scrollDOM.scrollTop,
    }),
  )
  clearTimeout(timer)
  if (lib.picker.value === filePicker) lib.settle()
  undo?.destroy()
  document.removeEventListener('pointerdown', rememberFocus, true)
  document.removeEventListener('keydown', trackTab, true)
  view.contentDOM.removeEventListener('keydown', preserveComposition, true)
  text.unobserve(changed)
  view.destroy()
  undoManager.destroy()
})
function format(prefix: string, suffix: string) {
  const { from, to } = view.state.selection.main
  if (from === to) return
  const remove =
    view.state.sliceDoc(Math.max(0, from - prefix.length), from) === prefix &&
    view.state.sliceDoc(to, to + suffix.length) === suffix
  const start = from + (remove ? -1 : 1) * prefix.length
  view.dispatch({
    changes: remove
      ? [
          { from: from - prefix.length, to: from },
          { from: to, to: to + suffix.length },
        ]
      : [
          { from, insert: prefix },
          { from: to, insert: suffix },
        ],
    selection: { anchor: start, head: start + to - from },
  })
  view.focus()
}
function addLink() {
  const target = fileTarget(url.value, lib.p)
  if (target) {
    linking.value = false
    const { from, to } = view.state.selection.main
    linkFile(target, from, to)
    url.value = ''
    return
  }
  if (!/^https?:\/\/\S+$/i.test(url.value) || !URL.canParse(url.value)) {
    say(tr('请输入完整的 http 或 https 链接'))
    return
  }
  linking.value = false
  format('[', '](' + url.value.replaceAll(')', '%29') + ')')
  url.value = ''
}
const composing = ref(false)
function uploadAttachments(files?: FileList, at = view.state.selection.main.to) {
  const doc = resource(id)
  if (!doc || archived.value || historyOpen.value || view.composing || view.state.readOnly) return
  const document = { resource: doc.publicId, after: at ? anchor(text, at - 1) : '' }
  if (files) lib.uploads.add(files, { document })
  else {
    view.focus()
    lib.uploads.choose({ document })
  }
}
function handleFileDrag(event: DragEvent) {
  const data = event.dataTransfer
  if (!data?.types.includes('Files')) return
  // CodeMirror otherwise reads a dropped file as plain text.
  event.preventDefault()
  event.stopPropagation()
  if (event.type === 'dragover') data.dropEffect = archived.value ? 'none' : 'copy'
  else if (data.files.length) {
    const at = view.posAtCoords({ x: event.clientX, y: event.clientY })
    uploadAttachments(data.files, at ?? undefined)
  }
}

async function insertUploaded() {
  const { documentLinks, queue } = lib.uploads
  if (!documentLinks.value.length || !lib.ready.value) return
  const doc = resource(id)
  const editable = () =>
    host.value && !historyOpen.value && !composing.value && !archived.value && !view.state.readOnly
  if (!doc || !editable()) return
  // Join a multi-file selection into one undo step, even when requests finish
  // out of order. Failed and cancelled transfers must not block the others.
  const waiting = new Set(
    queue.value
      .filter((j) => j.state === 'sending' || j.state === 'waiting')
      .map((j) => j.document?.batch),
  )
  const ready = documentLinks.value.filter(
    (link) => link.resource === doc.publicId && !waiting.has(link.batch) && lib.entry(link.file),
  )
  if (!ready.length) return
  const links = await lib.uploads.takeLinks(ready)
  if (!editable()) return lib.uploads.deferLinks(links)
  for (const batch of new Set(links.map((item) => item.batch))) {
    const items = links.filter((item) => item.batch === batch).sort((a, b) => a.index - b.index)
    const { after } = items[0]
    const left = after ? position(text, after) : -1
    if (left === undefined) {
      say(tr('插入位置已删除，附件已保存到共享文件'))
      continue
    }
    const files = items.flatMap(({ file }) => {
      const entry = lib.entry(file)
      return entry && !entry.trashed ? [{ file, name: entry.name }] : []
    })
    if (!files.length) continue
    undoManager.stopCapturing()
    insertAttachments(view, left + 1, lib.p, files)
    undoManager.stopCapturing()
  }
}

const filePicker = {
  get title() {
    return tr('插入共享文件')
  },
  mode: 'file',
} as const
async function pickFile() {
  const { from, to, empty } = view.state.selection.main
  const selected = view.state.sliceDoc(from, to)
  // A remote edit may shift the selection while the file dialog is open.
  // Follow surviving Y.Text items and reject an edited or deleted selection.
  const start = anchor(text, from)
  const end = empty ? '' : anchor(text, to - 1)
  const cursor = Y.createRelativePositionFromTypeIndex(text, from, from === text.length ? -1 : 0)
  const picked = await lib.pick(filePicker)
  await nextTick()
  if (!host.value) return
  view.focus()
  if (!picked || picked.kind === 'folder') return
  if (empty) {
    const at = Y.createAbsolutePositionFromRelativePosition(cursor, room.doc)
    if (at?.type === text) linkFile({ file: picked.id }, at.index, at.index)
    return
  }
  const left = position(text, start)
  const right = position(text, end)
  if (
    left === undefined ||
    right === undefined ||
    right < left ||
    view.state.sliceDoc(left, right + 1) !== selected
  ) {
    say(tr('选区已变更，请重新选择'))
    return
  }
  linkFile({ file: picked.id }, left, right + 1)
}
function linkFile(target: FilePlace, from: number, to: number) {
  undoManager.stopCapturing()
  insertFile(view, from, to, fileLink(lib.p, target), lib.entry(target.file)?.name || tr('共享文件'))
  undoManager.stopCapturing()
  view.focus()
}
function command(action: string) {
  slash.value = undefined
  if (action === 'task') return openPicker()
  if (action === 'file') return pickFile()
  if (action === 'upload') return uploadAttachments()
  if (action === 'history') {
    historyOpen.value = true
    return
  }
  if (action === 'notes') return openNote()
  if (action === 'download') return download()
  if (action === 'undo') undoLocal()
  if (action === 'redo') undoManager.redo()
  if (action === 'toggle') {
    const scroll = view.scrollDOM.scrollTop
    raw.value = !raw.value
    view.dispatch({ effects: redraw.of(null) })
    selectionChanged()
    requestAnimationFrame(() => {
      if (host.value) view.scrollDOM.scrollTop = scroll
    })
  }
  view.focus()
}
function clickText(e: MouseEvent) {
  const el = (e.target as HTMLElement).closest<HTMLElement>('[data-task],[data-note],[data-href]')
  if (!el || !view.state.selection.main.empty) return
  if (el.dataset.task) openTask(Number(el.dataset.task))
  else if (el.dataset.note) openNote(Number(el.dataset.note))
  else if (el.dataset.href) window.open(el.dataset.href, '_blank', 'noopener,noreferrer')
}
watch(
  edition,
  (v) => {
    if (v) historyOpen.value = true
  },
  { immediate: true },
)
function closeHistory() {
  historyOpen.value = false
  if (edition.value) void historyRouter.replace({ query: { ...currentRoute.query, version: undefined } })
  nextTick(() => view.focus())
}
function outline() {
  return sections(source.value, view.state.selection.main.head)
}
function jumpToHeading(at: number) {
  if (!host.value || at > view.state.doc.length) return
  selectRange(at)
}
defineExpose({ command, raw, follow, outline, jumpToHeading, historyOpen })
const referenceError = ref('')
const options = computed(() =>
  board.value!.tasks.filter((t) =>
    ('#' + t.num + ' ' + t.title).toLowerCase().includes(find.value.trim().toLowerCase()),
  ),
)
let undo: Y.UndoManager | undefined
const last = ref<{ task: number; source: string }>()
let timer: number
function openPicker() {
  referenceError.value = ''
  find.value = ''
  showPicker.value = true
}
async function insert(taskId?: number) {
  const t = task(taskId)
  if (!t || busy.value) return
  busy.value = true
  referenceError.value = ''
  const origin = {}
  const change = new Y.UndoManager(text, { trackedOrigins: new Set([origin]) })
  try {
    if (!room.online.value) throw Error(tr('请在文档重新连接后插入引用'))
    const line = view.state.doc.lineAt(view.state.selection.main.to)
    const value = (line.length ? '\n' : '') + '- [ ] ' + t.title.replace(/[\r\n]/g, ' ')
    room.doc.transact(() => text.insert(line.to, value), origin)
    const source = anchor(text, line.to + (line.length ? 1 : 0))
    await room.waitForSync()
    try {
      await write('/tasks/' + t.id + '/links', { resource: id, source })
    } catch (e) {
      await updateTask(t.id)
      if (linked(id, source)?.id !== t.id) throw e
    }
    undo?.destroy()
    undo = change
    last.value = { task: t.id, source }
    undoManager.stopCapturing()
    referenceTop = true
    clearTimeout(timer)
    timer = window.setTimeout(() => {
      last.value = undefined
      undo?.destroy()
    }, 9000)
    showPicker.value = false
    await nextTick()
    view.focus()
  } catch (e) {
    change.undo()
    change.destroy()
    referenceError.value = errorMessage(e)
  } finally {
    busy.value = false
  }
}
async function undoInsert() {
  if (!last.value || busy.value) return
  clearTimeout(timer)
  busy.value = true
  try {
    const item = last.value
    await room.waitForSync()
    if (linked(id, item.source)?.id !== item.task) throw Error(tr('关联已变更，请重新核对'))
    await write(
      '/tasks/' + item.task + '/links',
      { resource: id, source: item.source, strict: true },
      'DELETE',
    )
    undo?.undo()
    undo?.destroy()
    last.value = undefined
    view.focus()
  } catch (e) {
    say(errorMessage(e))
  } finally {
    busy.value = false
  }
}
function download() {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(
    new Blob([exportMarkdown(view.state.doc, refs.value)], { type: 'text/markdown' }),
  )
  a.download = resource(id)!.name + '.md'
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 500)
}
</script>
<template>
  <div ref="root" class="document" @keydown.esc="slash = undefined" @keydown.alt.f10="focusSelection">
    <div v-if="raw" class="row source-mode">
      <b>{{ tr('Markdown 源码') }}</b><button class="text push" @click="command('toggle')">
        <FileText />{{ tr('返回正文') }}
      </button>
    </div>
    <div class="pages" :inert="historyOpen">
      <article
        ref="host"
        class="source"
        :class="{ raw, empty: !source && !archived, 'keyboard-entry': keyboardEntry }"
        @dragover.capture="handleFileDrag"
        @drop.capture="handleFileDrag"
        @click="clickText"
      ></article>
    </div>
    <div
      v-if="
        !archived &&
        selection.length &&
        !dismissed &&
        !historyOpen &&
        (!panel || editing) &&
        !taskForm &&
        !notesOpen &&
        !showPicker &&
        !lib.picker.value &&
        !lib.place.value &&
        !linking
      "
      class="selection-menu row"
      ref="popup"
      role="toolbar"
      :aria-label="tr('选区操作')"
      aria-keyshortcuts="Alt+F10"
      @click.capture="press"
      @keydown="stepTools"
      @keydown.esc.stop="dismissPopup"
      @mousedown.prevent
    >
      <button
        class="icon"
        :aria-label="tr('加粗')"
        aria-keyshortcuts="Control+B Meta+B"
        :title="tr('加粗 · Ctrl B')"
        @click="format('**', '**')"
      >
        <Bold />
      </button>
      <button
        class="icon"
        :aria-label="tr('斜体')"
        aria-keyshortcuts="Control+I Meta+I"
        :title="tr('斜体 · Ctrl I')"
        @click="format('*', '*')"
      >
        <Italic />
      </button>
      <button class="icon" :aria-label="tr('插入链接')" :title="tr('插入链接')" @click="linking = true">
        <Link2 />
      </button>
      <button
        class="icon"
        :aria-label="tr('插入共享文件')"
        :title="tr('插入共享文件')"
        @click="pickFile"
      >
        <Paperclip />
      </button>
      <button class="icon" :title="tr('评论')" :aria-label="tr('评论')" @click="openNote(0, true)">
        <MessageCircle />
      </button>
      <button
        :title="current ? tr('查看任务') : tr('转为任务')"
        :aria-label="current ? tr('查看任务') : tr('转为任务')"
        @click="current ? openTask(current.id) : (taskForm = { source: selection[0] })"
      >
        <SquareCheck /><span>{{ current ? tr('查看任务') : tr('转为任务') }}</span>
      </button>
      <button
        class="icon"
        v-if="!current"
        :title="tr('关联已有任务')"
        :aria-label="tr('关联已有任务')"
        @click="taskForm = { source: selection[0], choose: true }"
      >
        <ArrowUpRight />
      </button>
      <button
        v-if="canChat"
        class="text"
        :aria-label="tr('整理选区')"
        :title="tr('整理选区')"
        @click="ask(selection)"
      >
        <Sparkles /><span>Pi</span>
      </button>
    </div>
    <div
      v-if="!archived && slash !== undefined && filtered.length && !historyOpen && editing"
      ref="popup"
      role="listbox"
      :aria-label="tr('插入块')"
      class="block-menu"
      @keydown.esc.stop="dismissPopup"
      @mousedown.prevent
    >
      <button
        v-for="(item, i) in filtered"
        role="option"
        :aria-selected="picked === i"
        :key="item[0]"
        @click="runBlock(item)"
      >
        <component :is="blockIcons[item[0]]" />{{ tr(item[0]) }}
        <span class="push syntax" v-if="item[1]" aria-hidden="true">{{
          item[0] === '表格' ? '| … |' : item[1].split('\n')[0].trim()
        }}</span>
      </button>
    </div>
    <VersionHistory
      :edition="edition"
      :key="edition"
      v-if="historyOpen"
      :room="room"
      :id="id"
      :source="source"
      @close="closeHistory"
    />
    <Dialog :title="tr('插入链接')" v-if="linking" @close="linking = false"
      ><form @submit.prevent="addLink">
        <label
          >{{ tr('链接地址') }}<input v-model.trim="url" type="text" inputmode="url" autofocus required
        /></label>
        <footer>
          <button class="primary">{{ tr('插入') }}</button>
        </footer>
      </form></Dialog
    >
    <Dialog
      v-if="notesOpen"
      :title="writing ? tr('选区评论') : tr('文档评论')"
      @close="notesOpen = false"
    >
      <template v-if="!writing && !note">
        <p v-if="!notes.length && !noteError" class="muted">{{ tr('暂无评论') }}</p>
        <button v-for="n in notes" class="note-row" @click="openNote(n.id)">
          <span class="ellipsis">{{ n.quote }}</span><span class="ellipsis"
            >{{ who(n.author) }}　{{ n.body }}</span
          ><span v-if="n.resolved"><Check /> {{ tr('已解决') }}</span>
        </button>
      </template>
      <template v-else>
        <blockquote class="note-quote">{{ writing ? pending.quote : note?.quote }}</blockquote>
        <template v-if="note">
          <div class="row">
            <button class="text" @click="locateNote(note)">{{ tr('定位原文') }}</button>
            <button v-if="!archived" class="outline push" :disabled="noteBusy" @click="postNote(true)">
              {{ note.resolved ? tr('重新打开') : tr('解决评论') }}
            </button>
          </div>
          <div v-for="item in [note, ...note.replies]" class="note-message">
            <b>{{ who(item.author) }}</b> <small>{{ dateTime(item.created) }}</small>
            <p>{{ item.body }}</p>
          </div>
        </template>
        <form v-if="!archived && !note?.resolved" @submit.prevent="postNote()">
          <label
            >{{ writing ? tr('评论') : tr('回复')
            }}<textarea autofocus required maxlength="4000" v-model="drafts[noteId]"></textarea>
          </label>
          <footer>
            <button class="primary" :disabled="noteBusy || !drafts[noteId]?.trim()">
              {{ writing ? tr('发表评论') : tr('发送回复') }}
            </button>
          </footer>
        </form>
      </template>
      <p v-if="noteError" class="error">{{ noteError }}</p>
    </Dialog>

    <div class="reference-undo row" v-if="last && !historyOpen">
      {{ tr('已引用任务')
      }}<button class="text" :disabled="busy" @click="undoInsert">{{ tr('撤销') }}</button>
    </div>
    <Dialog v-if="showPicker" :title="tr('引用任务')" @close="!busy && (showPicker = false)">
      <input
        autofocus
        type="search"
        :placeholder="tr('搜索任务')"
        :aria-label="tr('搜索任务')"
        v-model="find"
        @keydown.enter.prevent="!$event.isComposing && insert(options[0]?.id)"
      />
      <p class="error" v-if="referenceError">{{ referenceError }}</p>
      <p v-if="!options.length && board!.tasks.length" class="muted" role="status">
        {{ tr('无匹配任务') }}
      </p>
      <div class="pick-list">
        <button v-for="t in options" :key="t.id" :disabled="busy" @click="insert(t.id)">
          <small>#{{ t.num }}</small
          >{{ t.title }}
        </button>
      </div>
      <button
        v-if="!board!.tasks.length"
        @click="
          () => {
            showPicker = false
            taskForm = {}
          }
        "
      >
        {{ tr('新建任务') }}
      </button>
    </Dialog>
  </div>
</template>
