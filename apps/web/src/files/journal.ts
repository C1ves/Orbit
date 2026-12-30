// No document content is copied into the upload queue. The anchor identifies
// the preceding Y.Text item, or the beginning of the document.
export type DocumentTarget = { resource: string; after: string; batch: string; index: number }
export type DocumentLink = DocumentTarget & { key: string; file: number }

export type JobData = {
  key: string
  file: File
  parent?: number | null
  target?: number
  base?: number
  task?: number
  document?: DocumentTarget
  mode: 'new' | 'update' | 'keep'
  error?: string
}

// Keep the existing queue format and scope. A completed attachment waiting for
// its editor needs only IDs and a position, never a second copy of the file.
export function journal(scope: string) {
  const prefix = 'links:' + scope + ':'
  const references = () => IDBKeyRange.bound(prefix, prefix + '\uffff')
  const db = new Promise<IDBDatabase>((resolve, reject) => {
    const r = indexedDB.open('orbit-upload-queue', 1)
    r.onupgradeneeded = () => r.result.createObjectStore('pending')
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => reject(r.error)
  })
  const access = async <T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>) => {
    const conn = await db
    return new Promise<T>((resolve, reject) => {
      const tx = conn.transaction('pending', mode, { durability: 'strict' })
      const r = fn(tx.objectStore('pending'))
      tx.oncomplete = () => {
        resolve(r.result)
        if (import.meta.env.MODE === 'desktop' && mode === 'readwrite')
          window.dispatchEvent(new Event('orbit-uploads'))
      }
      tx.onabort = () => reject(tx.error)
    })
  }
  return {
    load: () =>
      access('readonly', (s) => s.getAll(IDBKeyRange.bound(scope + ':', scope + ':\uffff'))) as Promise<
        JobData[]
      >,
    keys: () =>
      access('readonly', (s) => s.getAllKeys(IDBKeyRange.bound(scope + ':', scope + ':\uffff'))).then(
        (keys) => keys.map((key) => String(key).slice(scope.length + 1)),
      ),
    get: (key: string) =>
      access('readonly', (s) => s.get(scope + ':' + key)) as Promise<JobData | undefined>,
    save: ({ key, file, parent, target, base, task, document, mode, error }: JobData) =>
      access('readwrite', (s) =>
        s.put(
          { key, file, parent, target, base, task, document: document && { ...document }, mode, error },
          scope + ':' + key,
        ),
      ),
    links: () => access('readonly', (s) => s.getAll(references())) as Promise<DocumentLink[]>,
    async complete(link: DocumentLink) {
      await access('readwrite', (s) => {
        const pending = scope + ':' + link.key
        const found = s.getKey(pending)
        found.onsuccess = () => {
          if (found.result === undefined) return
          s.delete(pending)
          s.put(link, prefix + link.key)
        }
        return found
      })
      return true
    },
    // Concurrent tabs may replay the same transfer. Claim only when the
    // target document is open, and take a whole selection in one transaction.
    claim: (keys: string[]) =>
      access('readwrite', (s) => {
        const found = s.getAllKeys(references())
        for (const key of keys) s.delete(prefix + key)
        return found
      }).then((found) => new Set(found.map((key) => String(key).slice(prefix.length)))),
    clear: () =>
      access('readwrite', (s) => {
        s.delete(references())
        return s.delete(IDBKeyRange.bound(scope + ':', scope + ':\uffff'))
      }),
    drop: (key: string) => access('readwrite', (s) => s.delete(scope + ':' + key)),
    close: () => db.then((d) => d.close()).catch(() => {}),
  }
}

export async function discardUploads(scope: string) {
  const store = journal(scope)
  try {
    await store.clear()
  } catch {
    /* Private browsing may disallow IndexedDB. Epochs also prevent replay. */
  } finally {
    await store.close()
  }
}
