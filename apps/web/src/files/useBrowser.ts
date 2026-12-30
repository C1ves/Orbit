import { tr, locale } from '../i18n'
import { randomUUID } from '../shared/browser'
import { archived } from '../projects/data'
import { computed, ref, watch, onMounted, onBeforeUnmount, nextTick } from 'vue'
import { useRoute, useRouter, onBeforeRouteLeave } from 'vue-router'
import { fileKinds } from '../labels'
import { within, type FileKind, type FileEntry } from '@orbit/contracts'
import { attempt, errorMessage, say } from '../shared/feedback'
import { useLibrary } from './library'
import { who } from '../projects/data'

export function useBrowser() {
  const lib = useLibrary(),
    route = useRoute(),
    router = useRouter()
  const { entry, entries, active, manage, base, pref, preview, organize } = lib
  const stored = JSON.parse(localStorage.getItem(pref) || '{}')
  const view = ref<'grid' | 'list'>(stored.view === 'list' ? 'list' : 'grid')
  const order = ref<'recent' | 'name' | 'size'>(stored.order || 'recent')
  const name = ref(''),
    selecting = ref<number[]>([])
  const folder = computed(() => Number(route.params.folder) || null)
  const trash = computed(() => route.params.folder === 'trash')
  const recent = computed(() => route.params.folder === 'recent')
  const type = ref<FileKind | 'all'>('all')
  const scroll = ref<HTMLElement>()
  const scope = computed(() => String(route.params.folder || 'root'))
  const isPlain = computed(
    () => !trash.value && !recent.value && !name.value.trim() && type.value === 'all',
  )
  const positions: Record<string, number> = stored.positions || {}
  const byScope: Record<string, { q: string; kind: FileKind | 'all' }> = stored.filters || {}
  const filters = computed(() => Object.entries(fileKinds).map(([value, label]) => ({ value, label })))
  const filtered = computed(() => {
    let rows: FileEntry[]
    const q = name.value.trim().toLowerCase()
    if (trash.value) rows = entries.value.filter((e) => e.trashRoot === e.id)
    else if (recent.value)
      rows = lib.recent.value.map((i) => entry(i)).filter((r): r is FileEntry => !!r && !r.trashed)
    else if (folder.value && (!entry(folder.value) || entry(folder.value)?.trashed)) rows = []
    else rows = active.value.filter((e) => q || e.parent === folder.value)
    rows = rows.filter(
      (e) => (type.value === 'all' || e.kind === type.value) && (!q || e.name.toLowerCase().includes(q)),
    )
    return rows.sort((a, b) => {
      const kind = Number(b.kind === 'folder') - Number(a.kind === 'folder')
      if (kind) return kind
      if (order.value === 'size') return (b.bytes || 0) - (a.bytes || 0) || b.id - a.id
      if (order.value === 'name') return a.name.localeCompare(b.name, locale.value, { numeric: true })
      if (recent.value) return lib.recent.value.indexOf(a.id) - lib.recent.value.indexOf(b.id)
      return (b.trashed || b.updated).localeCompare(a.trashed || a.updated) || b.id - a.id
    })
  })
  const selected = computed(() => filtered.value.filter((e) => selecting.value.includes(e.id)))
  const allMine = computed(() => selected.value.every(manage))
  const trail = computed(() => lib.path(folder.value))
  function remember() {
    if (route.name !== 'files') return
    const lastFolder = trash.value || recent.value ? stored.lastFolder : folder.value
    byScope[scope.value] = { q: name.value, kind: type.value }
    localStorage.setItem(
      pref,
      JSON.stringify({ view: view.value, order: order.value, lastFolder, filters: byScope, positions }),
    )
  }
  function saveScroll() {
    if (scroll.value) positions[scope.value] = scroll.value.scrollTop
  }
  function restore() {
    if (scroll.value) scroll.value.scrollTop = positions[scope.value] || 0
  }
  function clear() {
    name.value = ''
    type.value = 'all'
    selecting.value = []
  }
  watch(
    scope,
    () => {
      selecting.value = []
      name.value = byScope[scope.value]?.q || ''
      type.value = byScope[scope.value]?.kind || 'all'
      if (!trash.value && !recent.value) stored.lastFolder = folder.value
      nextTick(restore)
    },
    { immediate: true },
  )
  watch([name, type, order, view], () => {
    selecting.value = []
    remember()
  })
  // A card resumes the folder as it was when the user left. An explicit
  // link still needs the missing-folder view if the target is no longer there.
  const start = route.path
  if (folder.value && history.state?.orbitResume === start) {
    watch(
      lib.ready,
      () => {
        const id = folder.value
        if (route.path !== start || !id || lib.error.value) return
        const current = entry(id)
        if (current?.kind === 'folder' && !current.trashed) return
        void router.replace({ path: lib.folderPath(), state: { orbitResume: null } })
        say(tr('上次打开的文件夹已移除，已返回共享文件'))
      },
      { immediate: lib.ready.value, once: true },
    )
  }
  watch(lib.ready, () => nextTick(restore))
  watch(filtered, (rows) => {
    selecting.value = selecting.value.filter((id) => rows.some((e) => e.id === id))
  })
  onMounted(() => {
    restore()
    window.addEventListener('pagehide', remember)
  })
  onBeforeRouteLeave(() => {
    saveScroll()
    remember()
  })
  onBeforeUnmount(() => {
    window.removeEventListener('pagehide', remember)
  })
  function go(id?: number | string | null) {
    remember()
    void router.push(lib.folderPath(id))
  }
  function open(row: FileEntry) {
    if (row.trashed) {
      toggle(row)
      return
    }
    if (row.kind === 'folder') {
      lib.remember(row.id)
      go(row.id)
    } else void preview({ file: row.id })
  }
  let anchor: number | undefined
  function toggle(row: FileEntry, range = false) {
    const list = selecting.value
    const prev = filtered.value.findIndex((e) => e.id === anchor)
    if (range && prev !== -1) {
      const next = filtered.value.indexOf(row)
      selecting.value = [
        ...new Set([
          ...list,
          ...filtered.value.slice(Math.min(prev, next), Math.max(prev, next) + 1).map((r) => r.id),
        ]),
      ]
    } else {
      selecting.value = list.includes(row.id) ? list.filter((id) => id !== row.id) : [...list, row.id]
      anchor = row.id
    }
  }
  const editor = ref<{ entry?: FileEntry; value: string }>(),
    saving = ref(false),
    formError = ref('')
  function edit(item?: FileEntry) {
    editor.value = { entry: item, value: item?.name || '' }
    formError.value = ''
  }
  async function submit() {
    const value = editor.value
    if (!value || saving.value) return
    saving.value = true
    formError.value = ''
    try {
      if (value.entry)
        await lib.change(base + '/' + value.entry.id, { name: value.value.trim() }, 'PATCH')
      else {
        await lib.change(base + '/folders', {
          name: value.value.trim(),
          parent: folder.value,
          key: randomUUID(),
        })
        clear()
      }
      editor.value = undefined
    } catch (e) {
      formError.value = errorMessage(e)
    } finally {
      saving.value = false
    }
  }
  async function move(rows: FileEntry[], target?: number) {
    const exclude = [
      ...within(
        active.value,
        rows.map((e) => e.id),
      ),
    ]
    if (!target) {
      const destination = await lib.pick({ mode: 'folder', title: tr('移动到'), exclude })
      if (!destination) return
      target = destination.id
    }
    await attempt(async () => {
      await organize('move', rows, target || null)
      selecting.value = []
    })
  }
  const target = ref<number | null>(null),
    dropping = ref(false)
  function dragStart(e: DragEvent, row: FileEntry) {
    if (!e.dataTransfer || row.trashed || !manage(row)) return e.preventDefault()
    const ids = selecting.value.includes(row.id) ? selecting.value : [row.id]
    e.dataTransfer.setData('application/x-orbit-files', JSON.stringify({ p: lib.p, ids }))
    e.dataTransfer.effectAllowed = 'move'
  }
  function dragOver(e: DragEvent, id: number | null) {
    if (archived.value || trash.value || !e.dataTransfer) return
    if (e.dataTransfer.types.includes('Files')) {
      e.preventDefault()
      dropping.value = true
    } else if (id && e.dataTransfer.types.includes('application/x-orbit-files')) e.preventDefault()
    target.value = id
  }
  function leave() {
    dropping.value = false
    target.value = null
  }
  function drop(e: DragEvent, id?: number) {
    leave()
    if (archived.value || !e.dataTransfer || trash.value) return
    if (e.dataTransfer.files.length) {
      lib.uploads.add(e.dataTransfer.files, { parent: id || folder.value })
      return
    }
    const data = e.dataTransfer.getData('application/x-orbit-files')
    if (id && data) {
      try {
        const payload = JSON.parse(data)
        if (payload.p === lib.p)
          void move(
            active.value.filter((r) => payload.ids.includes(r.id)),
            id,
          )
      } catch {}
    }
  }
  function keydown(e: KeyboardEvent) {
    if (
      e.target instanceof HTMLInputElement ||
      document.querySelector('dialog[open]') ||
      e.defaultPrevented
    )
      return
    if (e.key === 'Escape' && selecting.value.length) {
      e.stopPropagation()
      selecting.value = []
    }
    if ((e.metaKey || e.ctrlKey) && e.key === 'a') {
      e.preventDefault()
      selecting.value = filtered.value.map((e) => e.id)
    }
    if (e.key === 'Delete' && selected.value.length && allMine.value)
      void attempt(() => organize(trash.value ? 'purge' : 'trash', selected.value))
    if (e.key === 'F2' && selected.value.length === 1 && allMine.value && !trash.value)
      edit(selected.value[0])
  }
  return {
    lib,
    view,
    order,
    name,
    selecting,
    folder,
    trash,
    recent,
    type,
    scroll,
    filters,
    filtered,
    selected,
    allMine,
    trail,
    isPlain,
    clear,
    go,
    open,
    toggle,
    editor,
    saving,
    formError,
    edit,
    submit,
    move,
    target,
    dropping,
    dragStart,
    dragOver,
    leave,
    drop,
    keydown,
    saveScroll,
    subtitle: (e: FileEntry) =>
      e.trashed
        ? tr('已移至回收站')
        : recent.value || name.value.trim()
          ? entry(e.parent)?.name || tr('共享文件')
          : who(e.author || e.owner),
  }
}
