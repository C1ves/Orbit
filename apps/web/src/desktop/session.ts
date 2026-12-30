import { tr } from '../i18n'
import { nextTick, watch } from 'vue'
import type { Identity, Project } from '@orbit/contracts'
import { me } from '../auth/session'
import { say } from '../shared/feedback'
import { HttpError, send } from '../shared/http'
import { clearCache, projectScope, read, reconcileCopies, write } from './db'
import {
  type Draft,
  type HeldUpload,
  heldUploads,
  saveBlob,
  cacheFailures,
  cachedProjects,
  preparingProjects,
  removingProjects,
  connection,
  disconnected,
  drafts,
  interrupted,
  interruption,
  issue,
  lastSync,
  offlineUploads,
  storageError,
} from './status'
import { discardUploads, journal } from '../files/journal'

type CachedLogin = { identity: Identity; until: number; verified: number }
const lock = 'orbit-desktop-lock'
const week = 7 * 24 * 3600 * 1000
let current: CachedLogin | undefined
let generation = 0
export const sessionGeneration = () => generation
let loggingOut = false

export function activeScope(path: string) {
  const identity = me.value
  const matches = (p: Project) => !!identity && path.startsWith(projectScope(identity.user.id, p))
  return (
    !!identity &&
    !!current &&
    !loggingOut &&
    current.identity.user.id === identity.user.id &&
    identity.projects.some(matches) &&
    current.identity.projects.some(matches)
  )
}
export function validDraft(draft: Draft) {
  const identity = me.value
  return (
    identity?.user.id === draft.uid &&
    identity.projects.some((p) => p.publicId === draft.projectKey && p.access_epoch === draft.access)
  )
}

export function lockSession() {
  generation++
  connection.value = 'locked'
  current = undefined
  drafts.value = []
  lastSync.value = {}
  offlineUploads.value = 0
  heldUploads.value = []
  cacheFailures.clear()
  cachedProjects.clear()
  preparingProjects.clear()
  removingProjects.clear()
  issue.value = ''
  localStorage.setItem(lock, '1')
  me.value = undefined
}

async function persist(login: CachedLogin) {
  await write(['session'], (store) => {
    if (current === login && !loggingOut) store('session').put(login, 'current')
  })
}

// A lost membership discards all of its generations. A project archive keeps
// the same membership but stops automatic replay of the old draft, so the
// author can export it without mutating a read-only room.
async function reconcile(identity: Identity) {
  const valid = () => current?.identity === identity && !loggingOut
  const { pending, revoked, copies } = await reconcileCopies<Draft>(
    identity.user.id,
    identity.projects,
    valid,
  )
  if (!valid()) return
  if (revoked) say(tr('项目访问权限已变更，已移除受限的本机副本和待同步修改'))
  drafts.value = pending
  for (const scope of cachedProjects) if (!copies.has(scope)) cachedProjects.delete(scope)
  for (const scope of cacheFailures.keys()) if (!copies.has(scope)) cacheFailures.delete(scope)
  for (const scope of copies) cachedProjects.add(scope)
  const visible = new Set(identity.projects.map((p) => p.id))
  for (const p of Object.keys(lastSync.value))
    if (!visible.has(Number(p))) delete lastSync.value[Number(p)]
}
function accept(login: CachedLogin) {
  current = login
  return Promise.all([persist(login), reconcile(login.identity)]).catch(storageError)
}

export async function identity(signal?: AbortSignal): Promise<Identity> {
  const ticket = generation
  const startedAt = interruption
  let until = 0
  let result: Identity
  try {
    const timeout = AbortSignal.timeout(5500)
    result = await send<Identity>(
      '/me',
      undefined,
      'GET',
      signal ? AbortSignal.any([signal, timeout]) : timeout,
      false,
      (r) => {
        until = Date.parse(r.headers.get('x-orbit-session-until') || '')
      },
    )
  } catch (e) {
    if (ticket === generation && e instanceof HttpError && [401, 403].includes(e.status)) lockSession()
    if (
      ticket !== generation ||
      loggingOut ||
      signal?.aborted ||
      (!interrupted(e) && !(e instanceof HttpError && [502, 503, 504].includes(e.status)))
    )
      throw e
    disconnected()
    const cached = current ?? (await read<CachedLogin>('session', 'current').catch(() => undefined))
    const now = Date.now()
    if (
      ticket !== generation ||
      localStorage.getItem(lock) ||
      !cached ||
      now < cached.verified - 60000 ||
      now >= cached.until
    ) {
      lockSession()
      throw Error(tr('请联网登录后再使用离线副本'))
    }
    current = cached
    await reconcile(cached.identity).catch(storageError)
    if (ticket !== generation || loggingOut || signal?.aborted) throw e
    return { ...cached.identity, admin: false }
  }
  if (ticket !== generation || loggingOut) throw Error(tr('登录状态已变化'))
  const verified = Date.now()
  await accept({
    identity: result,
    verified,
    until: Number.isFinite(until) ? Math.min(until, verified + week) : 0,
  })
  if (ticket !== generation || loggingOut) throw Error(tr('登录状态已变化'))
  localStorage.removeItem(lock)
  if (startedAt === interruption) connection.value = 'online'
  else disconnected()
  return result
}

export function changeProject(project: Project) {
  const identity = me.value
  if (!identity) return
  const old = identity.projects.find((p) => p.id === project.id)
  if (!old || old.publicId !== project.publicId) throw Error(tr('项目已变更，请重新打开'))
  if (
    old.version === project.version &&
    old.access_epoch === project.access_epoch &&
    old.epoch === project.epoch &&
    old.role === project.role
  )
    return
  me.value = {
    ...identity,
    projects: identity.projects.map((p) => (p.id === project.id ? { ...p, ...project } : p)),
  }
}

function permittedUpload(identity: Identity, key: string) {
  const [p, access, epoch, publicId] = key.split(':')
  const project = identity.projects.find(
    (row) => row.id === Number(p) && row.publicId === publicId && row.access_epoch === Number(access),
  )
  if (project) return { project, changed: project.epoch !== Number(epoch) }
}

export async function recoverUpload(item: HeldUpload, remove = false) {
  const allowed = () => {
    const account = me.value
    return account?.user.id === item.uid && permittedUpload(account, item.key)?.changed
  }
  if (!allowed()) return
  const jobs = journal('orbit-files:' + item.uid)
  try {
    if (remove) return await jobs.drop(item.key)
    const job = await jobs.get(item.key)
    if (!job || !allowed()) throw Error(tr('待上传文件已移除或无权访问'))
    saveBlob(job.file.name, job.file)
  } finally {
    await jobs.close()
  }
}

export function useSession() {
  let ticket = 0
  async function countTransfers() {
    const identity = me.value
    const n = ++ticket
    if (!identity) return
    const uid = identity.user.id
    const fresh = () => me.value?.user.id === uid && n === ticket && !loggingOut
    const jobs = journal('orbit-files:' + uid)
    try {
      const keys = await jobs.keys()
      if (!fresh()) return
      const held: HeldUpload[] = []
      let count = 0
      const stale: string[] = []
      for (const key of keys) {
        const match = permittedUpload(identity, key)
        if (!match) {
          stale.push(key)
          continue
        }
        if (match.changed) {
          const job = await jobs.get(key)
          if (!fresh()) return
          if (!job) continue
          held.push({ uid, key, projectName: match.project.name, name: job.file.name })
        }
        count++
      }
      if (!fresh()) return
      heldUploads.value = held
      offlineUploads.value = count
      if (stale.length) await Promise.all(stale.map((key) => jobs.drop(key)))
    } catch {
      storageError()
    } finally {
      await jobs.close()
    }
  }
  watch(
    () => me.value?.projects,
    () => void countTransfers(),
    { immediate: true },
  )
  window.addEventListener('orbit-uploads', () => void countTransfers())
  watch(
    me,
    (value, old) => {
      if (!value && old) {
        if (current) lockSession()
        return
      }
      if (!value || !current || current.identity === value || value.user.id !== current.identity.user.id)
        return
      const next = { ...current, identity: value }
      if (old && old.projects !== value.projects) void accept(next)
      else {
        current = next
        void persist(next).catch(storageError)
      }
    },
    { flush: 'sync' },
  )
}

export function checkExpiration() {
  if (current && me.value && connection.value === 'offline' && Date.now() >= current.until) {
    lockSession()
    say(tr('本机离线授权已到期，请联网重新登录'))
  }
}

export async function logout() {
  const user = me.value
  if (!user) return
  loggingOut = true
  localStorage.setItem(lock, '1')
  let localOnly = false
  try {
    await send('/auth/logout', {}, 'POST', AbortSignal.timeout(5000))
  } catch (e) {
    localOnly = !(e instanceof HttpError && e.status === 401)
  }
  lockSession()
  await nextTick()
  const uid = user.user.id
  try {
    await Promise.all([
      clearCache([uid + '/']),
      write(['session'], (store) => store('session').delete('current')),
      discardUploads('orbit-files:' + uid),
    ])
    // This is the dedicated app profile. Keep the theme and the login lock.
    for (const store of [localStorage, sessionStorage])
      for (const key of Object.keys(store))
        if (
          key.startsWith('orbit-') &&
          ![lock, 'orbit-theme', 'orbit-font', 'orbit-motion', 'orbit-language'].includes(key)
        )
          store.removeItem(key)
    issue.value = ''
  } catch {
    say(tr('已退出。本机存储不可用，请在 Windows 中清理客户端数据。'))
  }
  loggingOut = false
  if (localOnly) location.replace('/__orbit/signout')
}
