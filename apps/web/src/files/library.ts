import { tr, locale } from '../i18n'
import { randomUUID, copyText } from '../shared/browser'
import {
  computed,
  inject,
  onBeforeUnmount,
  onMounted,
  provide,
  ref,
  watch,
  shallowRef,
  type InjectionKey,
} from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  ancestors,
  defaultFileMiB,
  GiB,
  MiB,
  fileLink,
  type FileAccess,
  type FileEntry,
  type FileImpact,
  type FileLibrary,
  type FilePlace,
  type FileRevision,
} from '@orbit/contracts'
import { user } from '../auth/session'
import { board } from '../projects/data'
import { hasParentEntry } from '../projects/panels'
import { useFileLinks } from '../routeHistory'
import { onProjectEvent } from '../projects/useProject'
import { api } from '../shared/api'
import { attempt, say, errorMessage, confirmAction } from '../shared/feedback'
import { useUploads } from './uploads'
import { desktop, offline, pulse } from '../desktop/status'
import { projectScope } from '../desktop/db'
import { useCopies } from '../desktop/files'

export type PickerOptions = {
  title: string
  mode?: 'image' | 'file' | 'folder' | 'access'
  exclude?: number[]
}
export type FolderChoice = Pick<FileEntry, 'id' | 'name' | 'kind' | 'version' | 'number'>
const token: InjectionKey<ReturnType<typeof createLibrary>> = Symbol()
export const useLibrary = () => inject(token)!
export function provideLibrary() {
  const value = createLibrary()
  provide(token, value)
  return value
}
function createLibrary() {
  const route = useRoute(),
    router = useRouter()
  const p = board.value!.project.id,
    uid = user.value.id
  const base = '/projects/' + p + '/files'
  const pref = 'orbit-files:' + uid + ':' + p
  const library = shallowRef<FileLibrary>({ entries: [], links: [], maxBytes: defaultFileMiB * MiB })
  const ready = ref(false),
    error = ref('')
  const picker = shallowRef<PickerOptions>()
  const pendingQuestion = shallowRef<FilePlace>()
  let resolvePicker: ((entry?: FolderChoice) => void) | undefined
  const recent = ref<number[]>(JSON.parse(localStorage.getItem(pref + ':recent') || '[]'))
  const entries = computed(() => library.value.entries)
  const active = computed(() => entries.value.filter((e) => !e.trashed))
  const folders = computed(() => active.value.filter((e) => e.kind === 'folder'))
  const byId = computed(() => new Map(entries.value.map((e) => [e.id, e])))
  const entry = (id?: number | null) => (id ? byId.value.get(id) : undefined)
  const local = desktop
    ? useCopies(projectScope(uid, board.value!.project), p, entries, ready, entry)
    : undefined
  useFileLinks(p, uid, entries, entry)
  const manage = (row: FileEntry) =>
    !!board.value && !board.value.project.archived && (uid === row.owner || board.value.project.manage)
  const path = (parent: number | null) => ancestors(entries.value, parent)
  const place = computed<FilePlace | undefined>(() =>
    route.query.file
      ? {
          file: Number(route.query.file),
          version: Number(route.query.v) || undefined,
          page: Number(route.query.page) || undefined,
          line: Number(route.query.line) || undefined,
        }
      : undefined,
  )
  const rightsLabel = (a: FileAccess) => {
    const id = 'file' in a ? a.file : a.folder
    const current = entry(id)
    const label = !id
      ? tr('全部共享文件')
      : current && !current.trashed
        ? current.name
        : tr('文件不可用')
    return ('folder' in a && id ? tr('文件夹 · ') : '') + label
  }
  let alive = true,
    ticket = 0,
    applied = 0
  async function refresh() {
    const i = ++ticket
    try {
      const snapshot = await api<FileLibrary>(base)
      if (!alive || i < applied) return
      applied = i
      ready.value = true
      library.value = snapshot
      error.value = ''
    } catch (e) {
      if (alive && i === ticket) error.value = errorMessage(e)
      throw e
    }
  }
  let retryTimer: number | undefined
  function sync() {
    window.clearTimeout(retryTimer)
    void refresh().catch(() => {
      if (alive) retryTimer = window.setTimeout(sync, 5000)
    })
  }
  onProjectEvent('files-changed', sync)
  onProjectEvent('open', sync)
  if (desktop) watch(pulse, sync)
  onMounted(sync)
  onBeforeUnmount(() => {
    alive = false
    window.clearTimeout(retryTimer)
    settle()
  })
  const uploads = useUploads({
    base,
    key:
      pref +
      ':' +
      board.value!.project.access_epoch +
      ':' +
      board.value!.project.epoch +
      (desktop ? ':' + board.value!.project.publicId : ''),
    scope: desktop ? projectScope(uid, board.value!.project) : undefined,
    all: () => entries.value,
    manage,
    refresh,
    max: () => (ready.value ? library.value.maxBytes : undefined),
  })
  // The shared tray outlives the discussion view. Gate its file names until
  // room access is verified, without dropping any in-flight operations.
  const discussionReady = ref(false)
  const jobs = computed(() =>
    route.name === 'discussion' && !discussionReady.value ? [] : uploads.jobs.value,
  )
  function pick(options: PickerOptions) {
    settle()
    picker.value = options
    return new Promise<FolderChoice | undefined>((resolve) => {
      resolvePicker = resolve
    })
  }
  function settle(entry?: FolderChoice) {
    picker.value = undefined
    resolvePicker?.(entry)
    resolvePicker = undefined
  }
  const folderPath = (id?: number | string | null) => '/' + p + '/files' + (id ? '/' + id : '')
  function remember(id: number) {
    recent.value = [id, ...recent.value.filter((k) => k !== id)].slice(0, 40)
    localStorage.setItem(pref + ':recent', JSON.stringify(recent.value))
  }
  function content(
    file: number,
    version?: number | null,
    mode: 'preview' | 'download' | 'thumb' = 'preview',
  ) {
    if (local && offline.value && mode !== 'download') {
      const row = entry(file)
      return row ? local.url(row, version) : ''
    }
    return (
      '/api' +
      base +
      '/' +
      file +
      '/content?mode=' +
      mode +
      '&user=' +
      uid +
      (version ? '&version=' + version : '')
    )
  }
  function download(file: number, version?: number | null) {
    const row = entry(file)
    if (local && offline.value && row) {
      void attempt(() => local.download(row, version))
      return
    }
    const a = document.createElement('a')
    a.href = content(file, version, 'download')
    a.download = entry(file)?.name ?? ''
    a.click()
  }
  function preview(target: FilePlace, details = false) {
    remember(target.file)
    const replace = !!route.query.file
    const query = {
      ...route.query,
      file: target.file,
      v: target.version,
      page: target.page,
      line: target.line,
      info: details ? '1' : undefined,
    }
    return router[replace ? 'replace' : 'push']({
      path: route.path,
      query,
      state: { fileOverlay: replace ? !!history.state?.fileOverlay : true },
    })
  }
  const withoutPreview = () => ({
    path: route.path,
    query: {
      ...route.query,
      file: undefined,
      v: undefined,
      page: undefined,
      line: undefined,
      info: undefined,
    },
  })
  function closePreview() {
    if (history.state?.fileOverlay && hasParentEntry(route.path)) router.back()
    else void router.replace(withoutPreview())
  }
  async function copyLink(target: FilePlace) {
    const path = fileLink(p, target).slice(1)
    await copyText(new URL(router.resolve(path).href, location.origin).href)
    say(target.version ? tr('已复制版本链接') : tr('已复制文件链接'))
  }
  async function change<T>(path: string, body: unknown, method = 'POST') {
    try {
      const result = await api<T>(path, body, method)
      await refresh()
      return result
    } catch (e) {
      await refresh().catch(() => {})
      throw e
    }
  }
  function linkTask(task: number, file: number, remove = false) {
    return change('/projects/' + p + '/tasks/' + task + '/files', { file }, remove ? 'DELETE' : 'POST')
  }
  async function organize(
    action: 'move' | 'trash' | 'restore' | 'purge',
    rows: FileEntry[],
    parent?: number | null,
  ) {
    if (!rows.length) return false
    const ids = rows.map((r) => r.id)
    if (action === 'purge' || action === 'trash') {
      const impact = action === 'purge' ? await api<FileImpact>(base + '/impact', { ids }) : undefined
      const references = impact
        ? [
            ...impact.tasks.map((t) => '#' + t.num + ' ' + t.title),
            ...impact.resources.map(
              (r) => (r.kind === 'doc' ? tr('文档') : tr('白板')) + '「' + r.name + '」',
            ),
            ...(impact.privateRefs ? [tr('你的 Pi 引用')] : []),
          ]
        : []
      if (
        !(await confirmAction({
          title: impact ? tr('永久删除？') : tr('移至回收站？'),
          subject: rows.length === 1 ? rows[0].name : rows.length + tr(' 项资料'),
          description: impact
            ? tr('将删除 ') +
              impact.count +
              tr(' 项资料及全部历史版本，无法恢复。') +
              (references.length
                ? tr('关联将失效：') + references.join('、') + '。'
                : tr('现有分享链接将失效。'))
            : tr('项目成员将无法打开这些资料和原有引用。恢复后可重新使用。'),
          action: impact ? tr('永久删除') : tr('移至回收站'),
        }))
      )
        return false
    }
    await change(base + '/batch', { key: randomUUID(), action, ids, parent })
    const recovered = rows.length === 1 && action === 'restore' ? entry(ids[0]) : null
    say(
      recovered && (recovered.name !== rows[0].name || recovered.parent !== rows[0].parent)
        ? tr('已恢复到') + (entry(recovered.parent)?.name || tr('共享文件')) + ' · ' + recovered.name
        : {
            move: tr('已移动'),
            trash: tr('已移至回收站'),
            restore: tr('已恢复'),
            purge: tr('已永久删除'),
          }[action],
    )
    return true
  }
  async function versions(file: number) {
    return (await api<{ versions: FileRevision[] }>(base + '/' + file + '/versions')).versions
  }
  return {
    p,
    pref,
    local,
    base,
    library,
    ready,
    entries,
    active,
    folders,
    entry,
    place,
    manage,
    path,
    rightsLabel,
    refresh,
    uploads: { ...uploads, jobs, queue: uploads.jobs },
    discussionReady,
    pick,
    picker,
    settle,
    recent,
    remember,
    folderPath,
    error,
    content,
    download,
    preview,
    closePreview,
    withoutPreview,
    copyLink,
    change,
    linkTask,
    organize,
    versions,
    pendingQuestion,
  }
}
export function size(bytes: number | null) {
  if (bytes == null) return '—'
  if (bytes < 1024) return bytes + ' B'
  const [unit, scale]: [string, number] =
    bytes < MiB ? ['KB', 1024] : bytes < GiB ? ['MB', MiB] : ['GB', GiB]
  const n = bytes / scale
  return (
    new Intl.NumberFormat(locale.value, { maximumFractionDigits: n < 10 ? 1 : 0 }).format(n) + ' ' + unit
  )
}
