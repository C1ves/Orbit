import { tr } from '../i18n'
import { randomUUID } from '../shared/browser'
import { ref, shallowRef, onBeforeUnmount, watch } from 'vue'
import { connected, desktop, disconnected, localWrites, storageError } from '../desktop/status'
import { activeScope, lockSession } from '../desktop/session'
import { fileExtensions, extension, type FileEntry, type FileReceipt } from '@orbit/contracts'
import { headersFor, HttpError } from '../shared/api'
import { errorMessage, say } from '../shared/feedback'
import { journal, type DocumentLink, type DocumentTarget, type JobData } from './journal'

export type Intent = {
  parent?: number | null
  target?: number
  base?: number
  task?: number
  document?: Pick<DocumentTarget, 'resource' | 'after'>
  image?: boolean
  single?: boolean
  done?: (r: FileReceipt) => void
}
type Job = JobData & {
  state: 'waiting' | 'sending' | 'exists' | 'failed' | 'done' | 'review' | 'cancelled'
  progress: number
  existing?: FileEntry
  result?: FileReceipt
  request?: XMLHttpRequest
  journal?: Promise<boolean>
  done?: (r: FileReceipt) => void
}
type Options = {
  base: string
  key: string
  refresh: () => Promise<void>
  all: () => FileEntry[]
  max: () => number | undefined
  manage: (entry: FileEntry) => boolean
  scope?: string
}

function transfer(base: string, job: Job) {
  return new Promise<FileReceipt>((resolve, reject) => {
    const query = new URLSearchParams({ key: job.key, mode: job.mode })
    for (const name of ['target', 'base', 'parent', 'task'] as const)
      if (job[name]) query.set(name, String(job[name]))
    const xhr = new XMLHttpRequest()
    job.request = xhr
    xhr.open('POST', '/api' + base + '/upload?' + query)
    for (const [key, value] of Object.entries(headersFor(undefined, base)))
      xhr.setRequestHeader(key, value)
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) job.progress = Math.min(99, Math.round((e.loaded / e.total) * 100))
    }
    xhr.onabort = () => reject(new Error(tr('已取消')))
    xhr.onerror = () => {
      if (desktop && job.state === 'sending') disconnected()
      reject(new Error(tr('连接中断，请重试')))
    }
    xhr.responseType = 'json'
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300 && xhr.response?.id) resolve(xhr.response)
      else
        reject(
          new HttpError(
            xhr.status,
            tr(xhr.response?.message || '') ||
              (xhr.status === 413 ? tr('文件过大') : tr('上传失败，请重试')),
          ),
        )
    }
    const form = new FormData()
    form.append('file', job.file)
    xhr.send(form)
  })
}

export function useUploads(o: Options) {
  const jobs = ref<Job[]>([])
  const documentLinks = shallowRef<DocumentLink[]>([])
  const volatile = new Set<string>()
  const input = shallowRef<HTMLInputElement>()
  const folded = ref(false)
  let pending: Intent = {},
    live = true
  const working = new Set<Job>()
  const store = journal(o.key)
  function enabled() {
    return !o.scope || (connected.value && activeScope(o.scope))
  }
  function save(job: Job) {
    if (desktop) localWrites.value++
    return store
      .save(job)
      .then(() => true)
      .catch(() => {
        if (!desktop) return false
        storageError()
        if (!enabled()) {
          const pending = jobs.value.find((row) => row.key === job.key)
          if (pending && pending.state !== 'cancelled') {
            pending.state = 'failed'
            pending.error = tr('未能保存到本机，请检查磁盘空间后重试')
          }
        }
        return false
      })
      .finally(() => {
        if (desktop) localWrites.value--
      })
  }
  const drop = (job: Job) => {
    void store.drop(job.key).catch(() => {})
  }
  function remove(job: Job) {
    if (job.state === 'sending') job.request?.abort()
    drop(job)
    jobs.value = jobs.value.filter((j) => j.key !== job.key)
  }
  function cancel(job: Job) {
    job.state = 'cancelled'
    job.request?.abort()
    drop(job)
  }
  function findExisting(job: Job) {
    const name = job.file.name.normalize('NFC').trim().toLowerCase()
    return o
      .all()
      .find((e) => !e.trashed && e.parent === (job.parent ?? null) && e.name.toLowerCase() === name)
  }
  function fits(job: Job) {
    const limit = o.max()
    if (limit === undefined || job.file.size <= limit) return true
    job.state = 'failed'
    job.error = tr('单个文件不能超过 ') + Math.floor(limit / 1048576) + ' MB'
    return false
  }
  function retry(job: Job, mode: Job['mode'] = job.mode) {
    if (job.state === 'sending' || !fits(job)) return
    if (mode === 'update' && job.existing) {
      job.target = job.existing.id
      job.base = job.existing.version!
    }
    job.mode = mode
    job.existing = undefined
    job.error = undefined
    job.progress = 0
    job.state = 'waiting'
    if (desktop) job.journal = save(job)
    pump()
  }
  async function takeLinks(links: DocumentLink[]) {
    documentLinks.value = documentLinks.value.filter((item) => !links.includes(item))
    const keys = links.map((link) => link.key).filter((k) => !volatile.has(k))
    const claimed = keys.length ? await store.claim(keys).catch(() => new Set(keys)) : new Set<string>()
    return links.filter(({ key }) => volatile.delete(key) || claimed.has(key))
  }
  function deferLinks(links: DocumentLink[]) {
    for (const link of links) volatile.add(link.key)
    documentLinks.value = [...documentLinks.value, ...links]
  }
  async function send(job: Job) {
    if (!fits(job)) return
    job.state = 'sending'
    try {
      const recorded = await (job.journal ?? save(job))
      job.journal = undefined
      if (!live || job.state !== 'sending') return
      if (!enabled()) {
        job.state = 'waiting'
        return
      }
      const result = await transfer(o.base, job)
      if (!live || job.state !== 'sending') return
      const refresh = o.refresh().catch(() => say(tr('已上传，文件列表暂未同步')))
      if (job.document && !result.conflict) {
        const link = { ...job.document, key: job.key, file: result.id }
        const persisted = recorded && (await store.complete(link).catch(() => false))
        if (!persisted) {
          drop(job)
          volatile.add(job.key)
        }
        await refresh
        if (!live || job.state !== 'sending') return
        documentLinks.value = [...documentLinks.value, link]
      } else drop(job)
      job.progress = 100
      job.result = result
      job.state = result.conflict ? 'review' : 'done'
      if (!job.document || result.conflict) await refresh
      if (!live || result.conflict) return
      job.done?.(result)
      window.setTimeout(() => {
        if (live && job.state === 'done') remove(job)
      }, 3800)
    } catch (e) {
      if (!live || job.state !== 'sending') return
      if (desktop && !enabled()) {
        job.state = 'waiting'
        job.progress = 0
        return
      }
      if (desktop && e instanceof HttpError && e.status === 401) {
        lockSession()
        return
      }
      if (e instanceof HttpError && e.status === 409 && job.mode === 'new') {
        await o.refresh().catch(() => {})
        if (!live || job.state !== 'sending') return
        const match = findExisting(job)
        if (match) {
          job.existing = match
          job.state = 'exists'
          return
        }
      }
      job.error = errorMessage(e)
      job.state = 'failed'
      if (e instanceof HttpError && e.status >= 400 && e.status < 500) {
        if (desktop) await save(job)
        else drop(job)
      }
    } finally {
      job.request = undefined
    }
  }
  function pump() {
    // IndexedDB can return before the project-specific upload limit is known.
    if (o.max() === undefined) return
    while (live && enabled() && working.size < 3) {
      // A retry can be queued while its previous attempt is still unwinding.
      const job = jobs.value.find((j) => j.state === 'waiting' && !working.has(j))
      if (!job) return
      working.add(job)
      void send(job).finally(() => {
        working.delete(job)
        pump()
      })
    }
  }
  function add(files: FileList | File[], intent: Intent = {}) {
    folded.value = false
    const keys: string[] = []
    const { document, ...options } = intent
    const batch = document ? randomUUID() : ''
    for (const file of Array.from(files)) {
      const job: Job = {
        file,
        key: randomUUID(),
        state: 'waiting',
        mode: intent.target ? 'update' : document ? 'keep' : 'new',
        progress: 0,
        ...options,
        document: document && { ...document, batch, index: keys.length },
      }
      if (fits(job)) job.journal = save(job)
      jobs.value.push(job)
      keys.push(job.key)
    }
    pump()
    return keys
  }
  function choose(intent: Intent = {}) {
    if (!input.value) return
    pending = intent
    input.value.multiple = !(intent.single || intent.target)
    if (intent.image) input.value.accept = fileExtensions.image.map((ext) => '.' + ext).join(',')
    else input.value.removeAttribute('accept')
    input.value.value = ''
    input.value.click()
  }
  function picked() {
    const files = input.value?.files
    if (files?.length) add(files, pending)
    pending = {}
  }
  function updatable(j: Job) {
    return (
      j.existing &&
      j.existing.kind !== 'folder' &&
      o.manage(j.existing) &&
      extension(j.existing.name) === extension(j.file.name)
    )
  }
  watch(o.max, pump)
  void Promise.all([store.load(), store.links()])
    .then(([rows, links]) => {
      if (!live) return
      for (const r of rows)
        if (!jobs.value.some((j) => j.key === r.key))
          jobs.value.push({
            ...r,
            progress: 0,
            state: r.error ? 'failed' : 'waiting',
            journal: Promise.resolve(true),
          })
      documentLinks.value = [...documentLinks.value, ...links]
      pump()
    })
    .catch(() => {
      if (desktop) storageError()
    })
  if (desktop)
    watch(connected, (ready) => {
      if (ready) {
        pump()
        return
      }
      for (const job of jobs.value)
        if (job.state === 'sending') {
          job.state = 'waiting'
          job.progress = 0
          job.request?.abort()
        }
    })
  onBeforeUnmount(() => {
    live = false
    for (const job of jobs.value) job.request?.abort()
    void store.close()
  })
  return {
    jobs,
    input,
    folded,
    cancel,
    retry,
    remove,
    choose,
    picked,
    add,
    updatable,
    documentLinks,
    takeLinks,
    deferLinks,
  }
}
