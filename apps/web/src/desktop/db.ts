import { tr } from '../i18n'
import type { Project } from '@orbit/contracts'

const stores = ['session', 'copies', 'views', 'rooms', 'updates', 'outbox', 'pins', 'bytes'] as const
export type Store = (typeof stores)[number]
type Access = (name: Store) => IDBObjectStore
let database: Promise<IDBDatabase> | undefined

// WebView2 has a separate profile for each service, in addition to IndexedDB's
// normal origin isolation. Every project key also includes its public identity,
// membership generation and archive generation.
export const projectScope = (uid: number, project: Project) =>
  [uid, project.publicId, project.access_epoch, project.epoch, ''].join('/')
export const prefix = (key: string) => IDBKeyRange.bound(key, key + '\uffff')

function open() {
  if (!database) {
    database = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('orbit-desktop', 1)
      request.onupgradeneeded = () => {
        for (const name of stores) request.result.createObjectStore(name)
      }
      request.onsuccess = () => {
        const db = request.result
        db.onversionchange = () => {
          db.close()
          database = undefined
        }
        // WebView2 grants persistent storage to the app's own origin. A denied
        // request must not stop IndexedDB from working in best-effort mode.
        void navigator.storage?.persist?.().catch(() => {})
        resolve(db)
      }
      request.onerror = () => {
        database = undefined
        reject(request.error)
      }
    })
  }
  return database
}

export async function read<T>(store: Store, key: string): Promise<T | undefined> {
  const db = await open()
  return new Promise((resolve, reject) => {
    const r = db.transaction(store).objectStore(store).get(key)
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => reject(r.error)
  })
}
export async function all<T>(store: Store, path: string): Promise<T[]> {
  const db = await open()
  return new Promise((resolve, reject) => {
    const r = db.transaction(store).objectStore(store).getAll(prefix(path))
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => reject(r.error)
  })
}
export async function keys(store: Store, path = ''): Promise<string[]> {
  const db = await open()
  return new Promise((resolve, reject) => {
    const r = db.transaction(store).objectStore(store).getAllKeys(prefix(path))
    r.onsuccess = () => resolve(r.result as string[])
    r.onerror = () => reject(r.error)
  })
}

// Resolve only once committed. Callers can batch the cursor with its data,
// or a Yjs change with its outbox marker, in one durable transaction.
export async function write(names: readonly Store[], run: (store: Access) => void) {
  const db = await open()
  return new Promise<void>((resolve, reject) => {
    const transaction = db.transaction([...names], 'readwrite', { durability: 'strict' })
    transaction.oncomplete = () => resolve()
    transaction.onabort = () => reject(transaction.error ?? Error(tr('本机存储操作已中止')))
    try {
      run((name) => transaction.objectStore(name))
    } catch (error) {
      transaction.abort()
      reject(error)
    }
  })
}

export async function clearCache(paths?: string[]) {
  await write(stores, (store) => {
    for (const name of stores) {
      if (!paths) store(name).clear()
      else if (name !== 'session') for (const path of paths) store(name).delete(prefix(path))
    }
  })
}

// Walk one key per project generation, not one key per 4 MiB block. A changed
// archive state keeps only the rooms that still have unsent edits. A revoked
// membership keeps nothing, including orphaned chunks from interrupted saves.
export async function reconcileCopies<T extends { key: string }>(
  uid: number,
  projects: readonly Project[],
  valid: () => boolean,
) {
  const root = uid + '/'
  const active = new Set(projects.map((p) => projectScope(uid, p)))
  const memberships = new Set(projects.map((p) => root + p.publicId + '/' + p.access_epoch + '/'))
  const allowed = (key: string) => memberships.has(key.split('/').slice(0, 3).join('/') + '/')
  const names = stores.filter((name) => name !== 'session')
  let pending: T[] = []
  let revoked = false
  const copies = new Set<string>()
  await write(names, (store) => {
    if (!valid()) return
    const drafts = store('outbox').getAll(prefix(root))
    drafts.onsuccess = () => {
      if (!valid()) return
      pending = drafts.result.filter((draft: T) => allowed(draft.key))
      revoked = pending.length !== drafts.result.length
      const protectedRooms = new Set(pending.map((draft) => draft.key))
      // No other update can be committed between reading the outbox and
      // pruning the old generations, as they share this same transaction.
      for (const name of names) {
        const items = store(name).openKeyCursor(prefix(root))
        items.onsuccess = () => {
          const cursor = items.result
          if (!cursor) return
          const key = String(cursor.key)
          const parts = key.split('/')
          const scope = parts.slice(0, 4).join('/') + '/'
          let group = scope
          let keep = active.has(scope)
          if (keep && name === 'copies') copies.add(scope)
          if (!keep && allowed(key) && ['rooms', 'updates', 'outbox'].includes(name)) {
            group = parts.slice(0, 6).join('/') + '/'
            keep = protectedRooms.has(group)
          }
          if (!keep) store(name).delete(prefix(group))
          // All keys here are generated ASCII identifiers, never file names.
          if (group + '\uffff' > key) cursor.continue(group + '\uffff')
          else cursor.continue()
        }
      }
    }
  })
  return { pending, revoked, copies }
}

// A stale UI must never clear a new edit. Check the durable outbox and
// remove the materialized copy in the same write transaction.
export async function removeCleanCopy(scope: string, valid: () => boolean) {
  const removable = ['copies', 'views', 'rooms', 'updates', 'pins', 'bytes'] as const
  let removed = false
  await write([...removable, 'outbox'], (store) => {
    const pending = store('outbox').getKey(prefix(scope))
    pending.onsuccess = () => {
      if (!valid() || pending.result !== undefined) return
      for (const name of removable) store(name).delete(prefix(scope))
      removed = true
    }
  })
  return removed
}
