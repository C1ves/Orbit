import { tr } from './i18n'
import { computed, onScopeDispose, shallowRef, watchEffect, type Ref } from 'vue'
import { createWebHistory, type Router, type RouterHistory } from 'vue-router'
import { internalPath, publicPath, linkKeys, type FileEntry, type LinkIds } from '@orbit/contracts'
import { me } from './auth/session'
import { board } from './projects/data'
import { api, HttpError } from './shared/api'
import { errorMessage, say } from './shared/feedback'

type FileIndex = {
  project: number
  uid: number
  entry: (id: number) => FileEntry | undefined
  byKey: (key: string) => FileEntry | undefined
}
const files = shallowRef<FileIndex>()

// Reuse the current workspace's library. Resolving links in Markdown is always local.
export function useFileLinks(
  project: number,
  uid: number,
  entries: Ref<FileEntry[]>,
  entry: FileIndex['entry'],
) {
  const index = computed(() => new Map(entries.value.map((item) => [item.publicId, item])))
  const source = { project, uid, entry, byKey: (key: string) => index.value.get(key) }
  files.value = source
  onScopeDispose(() => {
    if (files.value === source) files.value = undefined
  })
}

function library(p: number) {
  return files.value?.project === p && files.value.uid === me.value?.user.id ? files.value : undefined
}

// Back must still run the editor's unsaved-change guard offline, even when the
// previous workspace is no longer mounted. Keep just recent, verified IDs in
// this tab, scoped to the account, project and membership generation.
const visits: { scope: string; key: string; id: number }[] = []
function scope(project: number, view: string) {
  const session = me.value
  const member = session?.projects.find((p) => p.id === project)
  if (session && member)
    return [session.user.id, project, member.epoch, member.access_epoch, view].join(':')
}
function remember(path: string, ids: LinkIds) {
  if (!ids.project) return
  const keys = linkKeys(path)
  const id = ids.resource ?? ids.task ?? ids.folder ?? ids.file
  const key = keys.resource ?? keys.task ?? keys.folder ?? keys.file
  if (!key || !id) return
  const prefix = scope(ids.project, path.split('/')[3])
  if (!prefix || visits.some((item) => item.scope === prefix && item.key === key)) return
  if (visits.length >= 100) visits.shift()
  visits.push({ scope: prefix, key, id })
}
function visitedKey(project: number, view: string, id: number) {
  if (!id) return
  const prefix = scope(project, view)
  return visits.find((item) => item.scope === prefix && item.id === id)?.key
}

export function localPath(path: string) {
  const keys = linkKeys(path)
  if (!Object.keys(keys).length) return internalPath(path)
  const [, , segment, view] = path.split('/')
  const project = keys.project
    ? me.value?.projects.find((row) => row.publicId === keys.project)?.id
    : Number(internalPath('/p/' + segment + '/board').split('/')[1])
  return internalPath(path, (kind, key) => {
    if (!project) return
    if (kind === 'project') return project
    if (board.value?.project.id !== project) {
      const prefix = scope(project, view)
      return visits.find((item) => item.scope === prefix && item.key === key)?.id
    }
    if (kind === 'resource')
      return board.value.resources.find((r) => r.publicId === key && r.kind === view)?.id
    if (kind === 'task') return board.value.tasks.find((row) => row.publicId === key)?.id
    const row = library(project)?.byKey(key)
    if (row && (row.kind === 'folder') === (kind === 'folder')) return row.id
  })
}

function address(path: string) {
  if (!/^\/\d+\//.test(path)) return path
  const url = new URL(path, location.origin)
  const [, id, view, item] = url.pathname.split('/')
  const p = Number(id)
  const active = board.value?.project.id === p ? board.value : undefined
  const project = active?.project ?? me.value?.projects.find((row) => row.id === p)
  const task = Number(url.searchParams.get('task'))
  const file = Number(url.searchParams.get('file'))
  const keys = { project: project?.publicId }
  if (view === 'doc' || view === 'canvas')
    return publicPath(path, {
      ...keys,
      resource:
        active?.resources.find((r) => r.kind === view && r.id === Number(item))?.publicId ??
        visitedKey(p, view, Number(item)),
    })
  if (view === 'board' && task)
    return publicPath(path, {
      ...keys,
      task: active?.tasks.find((t) => t.id === task)?.publicId ?? visitedKey(p, 'task', task),
    })
  if (view === 'files') {
    const lib = library(p)
    return publicPath(path, {
      ...keys,
      folder: lib?.entry(Number(item))?.publicId ?? visitedKey(p, view, Number(item)),
      file: lib?.entry(file)?.publicId ?? visitedKey(p, 'file', file),
    })
  }
  return publicPath(path, keys)
}

// Deep links are resolved after login. Only the pathname goes to the server.
// Search filters, version anchors and private thread state stay in this tab.
export async function resolveLink(router: Router, fullPath: string) {
  const uid = me.value?.user.id
  if (!uid) return false
  let target = localPath(fullPath)
  try {
    if (target.startsWith('/p/')) {
      const path = target.split(/[?#]/, 1)[0]
      const { ids } = await api<{ ids: LinkIds }>('/links/resolve?path=' + encodeURIComponent(path))
      if (me.value?.user.id !== uid) return false
      remember(path, ids)
      target = internalPath(target, (kind) => ids[kind])
    }
    if (!/^\/\d+\//.test(target)) throw Error(tr('链接无效'))
    const { path, query, hash } = router.resolve(target)
    return { path, query, hash, replace: true }
  } catch (e) {
    if (e instanceof HttpError && e.status === 401)
      return { name: 'login', query: { next: fullPath }, replace: true }
    say(errorMessage(e))
    return { path: '/', replace: true }
  }
}

// Vue Router and live rooms keep their numeric keys even as public links hydrate.
export function createOrbitHistory() {
  const web = createWebHistory('/')
  const history: RouterHistory = {
    base: web.base,
    get location() {
      return localPath(web.location)
    },
    get state() {
      return web.state
    },
    createHref: (to) => web.createHref(address(to)),
    push: (to, data) => web.push(address(to), data),
    replace: (to, data) => web.replace(address(to), data),
    listen: (callback) => web.listen((to, from, info) => callback(localPath(to), localPath(from), info)),
    go: web.go,
    destroy: web.destroy,
  }
  function followLinks(router: Router) {
    return watchEffect(
      () => {
        const current = router.currentRoute.value
        if (!me.value) visits.length = 0
        if (!current.params.p || !me.value) return
        const next = address(current.fullPath)
        // During Back, the address may already point at a different view whose
        // navigation guards are still waiting for a document save.
        if (history.location !== localPath(next)) return
        if (web.location !== next) web.replace(next, { scroll: web.state.scroll })
        if (board.value?.project.id === Number(current.params.p)) {
          remember(next, {
            project: Number(current.params.p),
            resource: Number(current.params.resource) || undefined,
            task: current.name === 'board' ? Number(current.query.task) : undefined,
            folder: Number(current.params.folder) || undefined,
            file: Number(current.query.file) || undefined,
          })
        }
      },
      { flush: 'post' },
    )
  }
  return { history, followLinks }
}
