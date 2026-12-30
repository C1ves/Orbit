import { tr } from '../i18n'
import { watch } from 'vue'
import { HocuspocusProvider } from '@hocuspocus/provider'
import * as Y from 'yjs'
import { roomIdentity, type ProjectCopy } from '@orbit/contracts'
import { me } from '../auth/session'
import { activeScope } from './session'
import { checkpoint, hydrate, replays, seed } from './rooms'
import {
  activeRooms,
  connected,
  type Draft,
  drafts,
  issue,
  seeding,
  preparingProjects,
  cacheFailures,
  removingProjects,
  storageError,
} from './status'
import { projectScope, read } from './db'

const requested = new Map<string, ProjectCopy>()
let preparing = false
export async function cacheProject(scope: string, copy: ProjectCopy) {
  if (!activeScope(scope) || !connected.value || removingProjects.has(scope)) {
    preparingProjects.delete(scope)
    return
  }
  preparingProjects.add(scope)
  requested.set(scope, copy)
  if (preparing) return
  preparing = true
  try {
    while (requested.size && connected.value) {
      const [key, next] = requested.entries().next().value!
      requested.delete(key)
      const rooms = [...next.board.resources]
      let failures = 0
      async function prepare() {
        while (rooms.length && connected.value && activeScope(key)) {
          const item = rooms.shift()!
          seeding.value++
          try {
            await seed(key, next.board.project.id, item)
          } catch {
            failures++
          } finally {
            seeding.value--
          }
        }
      }
      await Promise.all([prepare(), prepare()])
      if (connected.value && activeScope(key)) {
        if (failures) cacheFailures.set(key, failures)
        else cacheFailures.delete(key)
      }
      if (!requested.has(key)) preparingProjects.delete(key)
    }
  } finally {
    for (const key of requested.keys()) preparingProjects.delete(key)
    requested.clear()
    preparing = false
  }
}

// Only one background room is opened at a time. Foreground editors take
// ownership immediately. Replaying the same Yjs structs is idempotent even
// if a previous process died between the server commit and the local ack.
async function push(draft: Draft) {
  const project = me.value?.projects.find((p) => p.publicId === draft.projectKey)
  const valid = () => connected.value && activeScope(draft.key) && !activeRooms.has(draft.key)
  if (!valid() || !project || project.archived || project.epoch !== draft.epoch) return
  const copy = await read<ProjectCopy>('copies', projectScope(draft.uid, project))
  const row = copy?.board.resources.find(
    (r) => r.id === draft.resource && r.publicId === draft.resourceKey,
  )
  if (!row || !valid()) return
  const doc = new Y.Doc()
  try {
    const state = await hydrate(doc, draft.key)
    if (!state.dirty || !valid()) return
    await new Promise<void>((resolve, reject) => {
      let closed = false
      const provider = new HocuspocusProvider({
        url: (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/collab',
        name: draft.project + ':' + draft.resource,
        token: roomIdentity(draft.uid, project),
        document: doc,
        awareness: null,
        onAuthenticationFailed() {
          finish(Error(tr('请重新核对项目权限')))
        },
        onStateless({ payload }) {
          if (
            closed ||
            !valid() ||
            provider.authorizedScope !== 'read-write' ||
            provider.hasUnsyncedChanges
          )
            return
          if (payload === 'saved:1') {
            const commit = checkpoint(draft, doc, row!.revision ?? 0, true)
            finish(undefined, commit)
          }
          if (payload === 'failed:1') finish(Error(tr('云端暂时无法保存，修改保留在本机')))
        },
      })
      const interval = window.setInterval(() => {
        if (!valid()) {
          finish()
          return
        }
        if (provider.synced && !provider.hasUnsyncedChanges) provider.sendStateless('1')
      }, 300)
      const timer = window.setTimeout(() => finish(Error(tr('暂未收到云端确认，已保留本机修改'))), 20000)
      function finish(error?: Error, commit?: Promise<void>) {
        if (closed) return
        closed = true
        clearInterval(interval)
        clearTimeout(timer)
        replays.delete(draft.key)
        provider.destroy()
        if (error) reject(error)
        else resolve(commit)
      }
      replays.set(draft.key, () => finish())
    })
  } finally {
    doc.destroy()
  }
}

let replaying = false
let again = false
export async function replay() {
  if (!connected.value || !me.value) return
  if (replaying) {
    again = true
    return
  }
  replaying = true
  try {
    do {
      again = false
      for (const draft of drafts.value) {
        if (!connected.value) return
        try {
          await push(draft)
        } catch (error) {
          if (error instanceof DOMException) storageError()
          else if (connected.value && activeScope(draft.key))
            issue.value = tr('还有修改等待云端确认，将自动重试')
        }
      }
    } while (again)
  } finally {
    replaying = false
  }
}
watch([me, connected], () => {
  for (const [key, cancel] of replays) if (!connected.value || !activeScope(key)) cancel()
})
