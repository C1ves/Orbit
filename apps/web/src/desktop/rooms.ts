import { tr } from '../i18n'
import * as Y from 'yjs'
import type { Project, Resource } from '@orbit/contracts'
import { randomUUID } from '../shared/browser'
import { headersFor } from '../shared/http'
import { all, prefix, projectScope, read, write } from './db'
import { activeScope, validDraft, lockSession, sessionGeneration } from './session'
import {
  activeRooms,
  connected,
  type Draft,
  drafts,
  localWrites,
  storageError,
  saveBlob,
} from './status'

export const roomKey = (scope: string, resource: Resource) => scope + 'r/' + resource.publicId + '/'
export const replays = new Map<string, () => void>()
const revisions = new Map<string, number>()
const snapshots = new Map<string, AbortController>()
let cacheGeneration = -1
function freshRevisions() {
  if (cacheGeneration !== sessionGeneration()) {
    cacheGeneration = sessionGeneration()
    revisions.clear()
    for (const request of snapshots.values()) request.abort()
    snapshots.clear()
  }
  return revisions
}
export function invalidateRoom(key: string) {
  revisions.delete(key)
  snapshots.get(key)?.abort()
  snapshots.delete(key)
}
export type RoomData = { bytes: Uint8Array; revision: number }

export function describe(uid: number, project: Project, resource: Resource): Draft {
  return {
    key: roomKey(projectScope(uid, project), resource),
    uid,
    project: project.id,
    projectName: project.name,
    projectKey: project.publicId,
    access: project.access_epoch,
    epoch: project.epoch,
    resource: resource.id,
    resourceKey: resource.publicId,
    name: resource.name,
    kind: resource.kind,
    updated: Date.now(),
  }
}

export async function hydrate(doc: Y.Doc, key: string, origin?: unknown) {
  const [base, changes, pending] = await Promise.all([
    read<RoomData>('rooms', key),
    all<Uint8Array>('updates', key),
    read<Draft>('outbox', key),
  ])
  if (base) Y.applyUpdate(doc, base.bytes, origin)
  if (changes.length) Y.applyUpdate(doc, Y.mergeUpdates(changes), origin)
  if (base && activeScope(key)) freshRevisions().set(key, base.revision)
  return { ready: !!base || !!pending, dirty: !!pending }
}

function remember(draft: Draft) {
  if (!validDraft(draft)) return
  drafts.value = [draft, ...drafts.value.filter((d) => d.key !== draft.key)]
}
export function forget(key: string) {
  drafts.value = drafts.value.filter((d) => d.key !== key)
}

// Save every update (including remote dependencies) with a durable dirty
// marker. A newer commit can never be cleared by an older socket callback.
export async function append(row: Draft, update: Uint8Array, local: boolean) {
  const draft = { ...row, updated: Date.now() }
  if (local) localWrites.value++
  try {
    await write(['updates', 'outbox'], (store) => {
      if (!activeScope(row.key)) return
      store('updates').put(update, row.key + randomUUID())
      if (local) store('outbox').put(draft, row.key)
    })
    if (local && activeScope(row.key)) remember(draft)
  } finally {
    if (local) localWrites.value--
  }
}

// Only the server's durable saved:<ticket> confirms delivery. Neither socket
// connection nor the first Yjs handshake is a commit acknowledgement.
export async function checkpoint(row: Draft, doc: Y.Doc, revision: number, confirmed: boolean) {
  const key = row.key
  invalidateRoom(key)
  const generation = sessionGeneration()
  const snapshot: RoomData = { bytes: Y.encodeStateAsUpdate(doc), revision }
  await write(['rooms', 'updates', 'outbox'], (store) => {
    if (!activeScope(key) || generation !== sessionGeneration()) return
    store('rooms').put(snapshot, key)
    store('updates').delete(prefix(key))
    if (confirmed) store('outbox').delete(key)
  })
  if (!activeScope(key) || generation !== sessionGeneration()) return
  freshRevisions().set(key, revision)
  if (confirmed) forget(key)
}

export async function seed(scope: string, p: number, resource: Resource) {
  const key = roomKey(scope, resource)
  const generation = sessionGeneration()
  const memo = freshRevisions()
  if ((memo.get(key) ?? -1) >= (resource.revision ?? 0)) return
  const request = new AbortController()
  const available = () =>
    !request.signal.aborted &&
    sessionGeneration() === generation &&
    connected.value &&
    activeScope(key) &&
    !activeRooms.has(key) &&
    !replays.has(key) &&
    !drafts.value.some((d) => d.key === key)
  if (!available() || snapshots.has(key)) return
  snapshots.set(key, request)
  try {
    const [stored, pending] = await Promise.all([
      read<RoomData>('rooms', key),
      read<Draft>('outbox', key),
    ])
    if (!available() || pending) return
    if (stored && stored.revision >= (resource.revision ?? 0)) {
      memo.set(key, stored.revision)
      return
    }
    const path = '/projects/' + p + '/resources/' + resource.id + '/snapshot'
    const res = await fetch('/api' + path, {
      headers: headersFor(),
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(25000)]),
    })
    if (!available()) return
    if (res.status === 401) {
      lockSession()
      return
    }
    const revision = Number(res.headers.get('x-orbit-revision'))
    if (
      !res.ok ||
      res.headers.get('x-orbit-resource') !== resource.publicId ||
      !Number.isInteger(revision) ||
      revision < (resource.revision ?? 0)
    )
      throw Error(tr('无法缓存文档'))
    const bytes = new Uint8Array(await res.arrayBuffer())
    let saved = false
    await write(['rooms', 'updates', 'outbox'], (store) => {
      if (!available()) return
      // A user may have opened, edited, and closed this room during the fetch.
      const dirty = store('outbox').getKey(key)
      dirty.onsuccess = () => {
        if (!available() || dirty.result !== undefined || (memo.get(key) ?? -1) > revision) return
        store('rooms').put({ bytes, revision }, key)
        store('updates').delete(prefix(key))
        saved = true
      }
    })
    if (saved && available()) memo.set(key, revision)
  } catch (error) {
    if (available()) throw error
  } finally {
    if (snapshots.get(key) === request) snapshots.delete(key)
  }
}

export function exportCopy(draft: Draft, doc: Y.Doc) {
  if (!validDraft(draft)) throw Error(tr('项目权限已变化，无法导出'))
  const isDoc = draft.kind === 'doc'
  const content = isDoc
    ? doc.getText('source').toString()
    : JSON.stringify(doc.getMap('shapes').toJSON(), null, 2)
  const name = draft.name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
  saveBlob(
    name + tr('-离线副本') + (isDoc ? '.md' : '.json'),
    new Blob([content], { type: 'application/octet-stream' }),
  )
}

export async function exportDraft(draft: Draft) {
  if (!validDraft(draft)) return
  const doc = new Y.Doc()
  try {
    const state = await hydrate(doc, draft.key)
    if (!state.ready || !validDraft(draft)) throw Error(tr('本机修改已同步或不可访问'))
    exportCopy(draft, doc)
  } finally {
    doc.destroy()
  }
}

export async function discardDraft(draft: Draft) {
  if (!validDraft(draft) || activeScope(draft.key)) return
  await write(['rooms', 'updates', 'outbox'], (store) => {
    store('rooms').delete(draft.key)
    store('updates').delete(prefix(draft.key))
    store('outbox').delete(draft.key)
  })
  invalidateRoom(draft.key)
  forget(draft.key)
}

export function own(key: string) {
  snapshots.get(key)?.abort()
  replays.get(key)?.()
  activeRooms.add(key)
  return () => {
    activeRooms.delete(key)
    if (connected.value) void import('./background').then((m) => m.replay()).catch(storageError)
  }
}
