import { tr } from '../i18n'
import { watch } from 'vue'
import {
  applyPull,
  linkKeys,
  type Identity,
  type LinkIds,
  type ProjectCopy,
  type ProjectPull,
} from '@orbit/contracts'
import { me } from '../auth/session'
import { HttpError, send } from '../shared/http'
import { say } from '../shared/feedback'
import { prefix, projectScope, read, write } from './db'
import { invalidateRoom } from './rooms'
import {
  activeScope,
  changeProject,
  checkExpiration,
  identity,
  sessionGeneration,
  useSession,
} from './session'
import type { Results } from './search.worker'
import {
  checking,
  cachedProjects,
  preparingProjects,
  removingProjects,
  connected,
  disconnected,
  inFlight,
  interrupted,
  issue,
  lastSync,
  offline,
  pulse,
  storageError,
} from './status'

type Copy = ProjectCopy & { synced: number }
const offlineAction = () => tr('这项操作需要联网。离线时仍可编辑已缓存的文档和白板。')
function scope(p: number) {
  const account = me.value
  const project = account?.projects.find((row) => row.id === p)
  if (!account || !project) throw new HttpError(404, tr('项目不存在或已无权访问'))
  const key = projectScope(account.user.id, project)
  if (removingProjects.has(key)) throw Error(tr('正在移除本机副本，请稍后重新打开'))
  return key
}

async function stored(key: string) {
  const before = await read<Copy>('copies', key).catch(() => {
    storageError()
    return undefined
  })
  if (before?.cursor && Array.isArray(before.board?.tasks) && Array.isArray(before.files?.entries))
    return before
}
const transient = (error: unknown) =>
  interrupted(error) || (error instanceof HttpError && [502, 503, 504].includes(error.status))

async function pull(p: number): Promise<Copy> {
  const key = scope(p)
  const cached = await stored(key)
  if (!activeScope(key)) throw new HttpError(404, tr('项目访问状态已变化'))
  if (cached) lastSync.value[p] = cached.synced
  if (connected.value) {
    inFlight.value++
    try {
      const url = '/projects/' + p + '/sync'
      const result = await send<ProjectPull>(
        url + (cached ? '?cursor=' + encodeURIComponent(cached.cursor) : ''),
        undefined,
        'GET',
        AbortSignal.timeout(15000),
      )
      if (!activeScope(key)) throw Error(tr('项目访问状态已变化'))
      const merged = applyPull(cached, result)
      changeProject(merged.board.project)
      const dest = scope(p)
      const copy = { ...merged, synced: Date.now() }
      const changed = dest !== key || !cached || cached.cursor !== copy.cursor || !('base' in result)
      if (changed) {
        let written = false
        await write(['copies', 'views', 'rooms', 'updates', 'pins', 'bytes'], (store) => {
          if (!activeScope(dest)) return
          store('copies').put(copy, dest)
          written = true
          if (!cached || dest !== key) return
          const live = new Set(copy.board.resources.map((r) => r.publicId))
          for (const room of cached.board.resources)
            if (!live.has(room.publicId)) {
              const roomKey = dest + 'r/' + room.publicId + '/'
              invalidateRoom(roomKey)
              store('rooms').delete(roomKey)
              store('updates').delete(prefix(roomKey))
              store('views').delete(prefix(dest + 'resources/' + room.id + '/'))
            }
          const files = new Map(copy.files.entries.filter((e) => !e.trashed).map((row) => [row.id, row]))
          for (const item of cached.files.entries) {
            const now = files.get(item.id)
            if (!now || now.updated !== item.updated)
              store('views').delete(prefix(dest + 'files/' + item.id + '/'))
            if (!now) {
              const path = dest + 'f/' + item.publicId + '/'
              store('pins').delete(path)
              store('bytes').delete(prefix(path))
            }
          }
          const tasks = new Map(copy.board.tasks.map((t) => [t.id, t]))
          for (const item of cached.board.tasks) {
            const now = tasks.get(item.id)
            if (!now || now.version !== item.version || now.comments !== item.comments)
              store('views').delete(dest + 'tasks/' + item.id)
          }
        }).catch(() => {
          written = false
          storageError()
        })
        if (!written) {
          if (!activeScope(dest)) throw Error(tr('项目访问状态已变化'))
          // Online reads can continue, but must not advertise a durable copy.
          return copy
        }
      }
      if (!activeScope(dest)) throw Error(tr('项目访问状态已变化'))
      lastSync.value[p] = copy.synced
      cachedProjects.add(dest)
      preparingProjects.add(dest)
      void import('./background')
        .then((m) => m.cacheProject(dest, copy))
        .catch(() => {
          preparingProjects.delete(dest)
          storageError()
        })
      return copy
    } catch (e) {
      if (!transient(e)) throw e
      disconnected()
    } finally {
      inFlight.value--
    }
  }
  if (!cached || !activeScope(key)) throw Error(tr('此项目尚无本机副本，请联网打开一次'))
  return cached
}

// Coalesce board, task and file refreshes. One trailing request covers events
// received while another pull was running. Never use an older base cursor.
const pending = new Map<string, Promise<Copy>>()
const waiting = new Map<string, Promise<Copy>>()
export const isPulling = (scope: string) => pending.has(scope)
export function pullProject(p: number) {
  const key = scope(p)
  const queued = waiting.get(key)
  if (queued) return queued
  const previous = pending.get(key)
  const ready = previous ? previous.catch(() => {}) : Promise.resolve()
  const next = ready
    .then(() => {
      waiting.delete(key)
      if (!activeScope(key)) throw Error(tr('项目访问状态已变化'))
      return pull(p)
    })
    .finally(() => {
      if (pending.get(key) === next) pending.delete(key)
    })
  waiting.set(key, next)
  pending.set(key, next)
  return next
}

async function cachedLink(path: string) {
  const target = new URLSearchParams(path.split('?')[1]).get('path') || ''
  const keys = linkKeys(target)
  const project = me.value?.projects.find((p) => p.publicId === keys.project)
  if (!project) throw Error(tr('找不到这个项目的离线副本'))
  const key = scope(project.id)
  const copy = await stored(key)
  if (!copy || !activeScope(key)) throw Error(tr('请联网打开链接'))
  const ids: LinkIds = { project: project.id }
  if (keys.resource) ids.resource = copy.board.resources.find((r) => r.publicId === keys.resource)?.id
  if (keys.task) ids.task = copy.board.tasks.find((t) => t.publicId === keys.task)?.id
  if (keys.file)
    ids.file = copy.files.entries.find((f) => f.publicId === keys.file && f.kind !== 'folder')?.id
  if (keys.folder)
    ids.folder = copy.files.entries.find((f) => f.publicId === keys.folder && f.kind === 'folder')?.id
  return { ids }
}

function offlineSearch(p: number, query: string, signal?: AbortSignal) {
  signal?.throwIfAborted()
  const key = scope(p)
  const generation = sessionGeneration()
  const params = new URLSearchParams(query)
  const worker = new Worker(new URL('./search.worker.ts', import.meta.url), { type: 'module' })
  return new Promise<Results>((resolve, reject) => {
    const stop = () => {
      worker.terminate()
      clearTimeout(timeout)
      signal?.removeEventListener('abort', cancel)
    }
    const cancel = () => {
      stop()
      reject(new DOMException(tr('已取消搜索'), 'AbortError'))
    }
    const fail = () => {
      stop()
      reject(Error(tr('无法检索本机副本，请联网后重试')))
    }
    const timeout = setTimeout(fail, 30000)
    signal?.addEventListener('abort', cancel, { once: true })
    worker.onerror = worker.onmessageerror = fail
    worker.onmessage = ({ data }: MessageEvent<Results | null>) => {
      if (!data) return fail()
      if (!activeScope(key) || generation !== sessionGeneration()) return cancel()
      stop()
      resolve(data)
    }
    worker.postMessage({
      scope: key,
      term: params.get('q') ?? '',
      offset: Number(params.get('offset')) || 0,
    })
  })
}

// Cache only a small set of read-only adjuncts. Never persist security
// responses, assistant conversations, invitations, tokens or failed requests.
async function view(path: string, project: number, part: string, signal?: AbortSignal) {
  const key = scope(project) + part
  if (connected.value) {
    try {
      const data = await send(path, undefined, 'GET', signal)
      await write(['views'], (store) => {
        if (activeScope(key)) store('views').put(data, key)
      }).catch(storageError)
      return data
    } catch (e) {
      if (signal?.aborted || !transient(e)) throw e
      disconnected()
    }
  }
  const value = await read('views', key)
  if (!activeScope(key)) throw Error(tr('项目访问状态已变化'))
  if (value !== undefined) return value
  // Basic task fields and links are part of every board snapshot. Keep the
  // inspector usable even if the discussion was never opened online.
  if (part.startsWith('tasks/')) return { comments: [], events: [], partial: true }
  if (part.endsWith('/notes')) return []
  if (part.startsWith('files/')) return { versions: [] }
  throw Error(tr('还未缓存这部分详情，请联网查看'))
}

export async function request<T>(
  path: string,
  body: unknown,
  method: string,
  signal?: AbortSignal,
): Promise<T> {
  if (method === 'GET' && path === '/me') return (await identity(signal)) as T
  if (method === 'GET' && me.value) {
    const match = path.match(/^\/projects\/(\d+)\/(board|files|tasks\/(\d+)\/summary)$/)
    if (match) {
      const copy = await pullProject(Number(match[1]))
      if (match[2] === 'board') return copy.board as T
      if (match[2] === 'files') return copy.files as T
      const task = Number(match[3])
      return {
        tasks: copy.board.tasks.filter((t) => t.id === task),
        links: copy.board.links.filter((l) => l.task === task),
      } as T
    }
    const extra = path.match(
      /^\/projects\/(\d+)\/(tasks\/\d+|files\/\d+\/versions|resources\/\d+\/(?:notes|versions))$/,
    )
    if (extra) return view(path, Number(extra[1]), extra[2], signal)
    const search = path.match(/^\/projects\/(\d+)\/search\?(.+)$/)
    if (offline.value && search) return (await offlineSearch(Number(search[1]), search[2], signal)) as T
    if (offline.value && path.startsWith('/links/resolve?')) return (await cachedLink(path)) as T
  }
  if (!connected.value && me.value && !path.startsWith('/auth/')) throw Error(offlineAction())
  try {
    return await send<T>(path, body, method, signal)
  } catch (e) {
    if (!signal?.aborted && transient(e) && me.value) {
      disconnected()
      throw Error(method === 'GET' ? offlineAction() : tr('与服务的连接中断，请恢复联网后核对操作结果'))
    }
    throw e
  }
}

export async function verify(force = true) {
  if (!me.value || checking.value) return
  checking.value = true
  const was = connected.value
  const uid = me.value.user.id
  try {
    const next = await identity()
    if (me.value?.user.id !== uid || next.user.id !== uid) return
    me.value = next
    if (connected.value) {
      if (force || !was) {
        issue.value = ''
        pulse.value++
      }
      void import('./background').then((m) => m.replay()).catch(storageError)
    }
  } catch (e) {
    if (!(e instanceof HttpError && [401, 403].includes(e.status)) && force)
      say(tr('同步未完成，请稍后重试'))
  } finally {
    checking.value = false
  }
}

export function startDesktop() {
  useSession()
  watch(
    () => me.value?.user.id,
    (uid) => {
      if (uid && connected.value) void import('./background').then((m) => m.replay()).catch(storageError)
    },
  )
  window.addEventListener('offline', disconnected)
  window.addEventListener('online', () => void verify())
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      checkExpiration()
      if (!connected.value) void verify()
    }
  })
  setInterval(() => {
    checkExpiration()
    if (!connected.value && navigator.onLine) void verify(false)
  }, 8000)
  setInterval(() => {
    if (connected.value && !document.hidden) void verify(false)
  }, 60000)
}
