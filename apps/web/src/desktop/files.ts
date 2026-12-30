import { tr } from '../i18n'
import { computed, onBeforeUnmount, ref, shallowReactive, watch, type Ref } from 'vue'
import { canPreview, type FileEntry } from '@orbit/contracts'
import { headersFor } from '../shared/http'
import { say } from '../shared/feedback'
import { all, prefix, write } from './db'
import { activeScope, lockSession } from './session'
import { connected, disconnected, interrupted, offline, pulse, saveBlob, storageError } from './status'

export type Pin = {
  key: string
  file: number
  version: number
  done: number
  digest?: string
  complete: boolean
}
const chunk = 4 * 1024 * 1024
const byteKey = (pin: Pin) => pin.key + pin.version + '/'
const asFile = async (pin: Pin, type = 'application/octet-stream') =>
  new Blob(await all<Blob>('bytes', byteKey(pin)), { type })

// Keep each immutable revision separately until the final digest is verified.
// A whole file is never converted to one large ArrayBuffer.
export function useCopies(
  scope: string,
  p: number,
  entries: Readonly<Ref<FileEntry[]>>,
  ready: Readonly<Ref<boolean>>,
  entry: (id: number) => FileEntry | undefined,
) {
  const pins = shallowReactive(new Map<number, Pin>())
  const urls = shallowReactive(new Map<number, string>())
  const errors = shallowReactive(new Map<number, string>())
  const jobs = new Map<number, AbortController>()
  const received = shallowReactive(new Map<number, number>())
  const loading = ref(true)
  const path = (row: FileEntry) => scope + 'f/' + row.publicId + '/'
  let alive = true
  const available = () => alive && activeScope(scope)
  const matches = (row: FileEntry, pin?: Pin): pin is Pin =>
    !!pin && !row.trashed && pin.key === path(row) && pin.version === row.version
  const prepared = (row: FileEntry, version?: number | null) => {
    const pin = pins.get(row.id)
    return matches(row, pin) && pin.complete && (!version || pin.version === version)
  }
  function forgetUrl(file: number) {
    const value = urls.get(file)
    if (value) URL.revokeObjectURL(value)
    urls.delete(file)
  }
  async function prepareUrl(row: FileEntry, pin: Pin) {
    if (urls.has(row.id) || !matches(row, pin) || !pin.complete || !canPreview(row.kind, row.mime))
      return
    const blob = await asFile(pin, row.mime!)
    if (
      !available() ||
      pins.get(row.id) !== pin ||
      urls.has(row.id) ||
      !offline.value ||
      blob.size !== row.bytes
    )
      return
    urls.set(row.id, URL.createObjectURL(blob))
  }
  function url(row: FileEntry, version?: number | null) {
    if (!prepared(row, version) || !canPreview(row.kind, row.mime)) return ''
    return urls.get(row.id) || ''
  }
  const transfers = computed(() => {
    const rows = []
    for (const [id, pin] of pins) {
      const row = entry(id)
      if (!row || row.trashed || prepared(row)) continue
      const bytes = matches(row, pin) ? (received.get(id) ?? pin.done) : 0
      const progress = Math.min(99, Math.floor((bytes * 100) / Math.max(1, row.bytes ?? 1)))
      rows.push({ row, progress, error: errors.get(id), bytes })
    }
    return rows
  })
  function status(row: FileEntry) {
    if (row.trashed || row.kind === 'folder') return ''
    const pin = pins.get(row.id)
    if (!pin) return offline.value ? tr('仅云端') : ''
    if (prepared(row)) return tr('离线可用')
    if (errors.has(row.id)) return tr('离线副本待重试')
    if (!matches(row, pin)) return tr('新版本待下载')
    if (offline.value) return tr('等待续传')
    const bytes = received.get(row.id) ?? pin.done
    return tr('下载中 ') + Math.min(99, Math.floor((bytes * 100) / Math.max(1, row.bytes ?? 1))) + '%'
  }
  async function download(row: FileEntry, version?: number | null) {
    const pin = pins.get(row.id)
    if (!pin || !prepared(row, version)) throw Error(tr('此版本未保留离线副本，请联网下载'))
    const data = await asFile(pin)
    if (!available() || pins.get(row.id) !== pin) return
    if (data.size !== row.bytes) throw Error(tr('本机副本不完整，请联网重新保存'))
    saveBlob(row.name, data)
  }
  async function remove(row: FileEntry) {
    const key = path(row)
    jobs.get(row.id)?.abort()
    forgetUrl(row.id)
    pins.delete(row.id)
    errors.delete(row.id)
    received.delete(row.id)
    await write(['bytes', 'pins'], (store) => {
      store('pins').delete(key)
      store('bytes').delete(prefix(key))
    })
  }
  async function start(row: FileEntry) {
    if (!available() || !row.version || row.trashed) return
    forgetUrl(row.id)
    const pin: Pin = { key: path(row), file: row.id, version: row.version, done: 0, complete: false }
    pins.set(row.id, pin)
    await write(['bytes', 'pins'], (store) => {
      if (!available() || pins.get(row.id) !== pin) return
      store('bytes').delete(prefix(pin.key))
      store('pins').put(pin, pin.key)
    })
  }
  async function transfer(row: FileEntry, signal: AbortSignal) {
    if (row.bytes === null || !row.version) return
    if (!matches(row, pins.get(row.id))) await start(row)
    let pin = pins.get(row.id)!
    const current = () =>
      available() && pins.get(row.id) === pin && entry(row.id)?.version === row.version
    const valid = () => current() && !signal.aborted && connected.value
    if (!valid()) return
    const length = row.bytes
    const { sha256 } = await import('@noble/hashes/sha2.js')
    const hash = sha256.create()
    let saved = 0
    for (const part of await all<Blob>('bytes', byteKey(pin))) {
      if (!valid()) return
      saved += part.size
      hash.update(new Uint8Array(await part.arrayBuffer()))
    }
    if (!valid()) return
    if (saved !== pin.done) {
      await start(row)
      throw Error(tr('离线副本缺少数据，请重新下载'))
    }
    const url =
      '/api/projects/' + p + '/files/' + row.id + '/content?mode=download&version=' + row.version
    while (valid() && (!pin.digest || pin.done < length)) {
      const end = Math.min(length, pin.done + chunk) - 1
      const headers = headersFor()
      if (length > chunk) headers.Range = 'bytes=' + pin.done + '-' + end
      const response = await fetch(url, {
        headers,
        signal: AbortSignal.any([signal, AbortSignal.timeout(45000)]),
      })
      if (!valid()) return
      if (response.status === 401) {
        lockSession()
        return
      }
      const digest = response.headers.get('x-orbit-sha256')
      const range = 'bytes ' + pin.done + '-' + end + '/' + length
      if (
        response.status !== (headers.Range ? 206 : 200) ||
        (headers.Range && response.headers.get('content-range') !== range) ||
        Number(response.headers.get('x-orbit-version')) !== row.version ||
        !digest ||
        !/^[0-9a-f]{64}$/.test(digest) ||
        (pin.digest && pin.digest !== digest)
      )
        throw Error(tr('无法核对云端版本，请刷新文件列表'))
      // Partial progress is ephemeral. Resume always starts at a committed chunk.
      const reader = response.body?.getReader()
      if (!reader) throw Error(tr('下载未完成，请重试'))
      const bytes = new Uint8Array(end + 1 - pin.done)
      let offset = 0
      let reported = 0
      try {
        for (;;) {
          const item = await reader.read()
          if (!valid()) return
          if (item.done) break
          if (item.value.length > bytes.length - offset) throw Error(tr('下载大小与云端记录不符'))
          bytes.set(item.value, offset)
          offset += item.value.length
          const now = performance.now()
          if (now - reported > 100 || offset === bytes.length) {
            received.set(row.id, pin.done + offset)
            reported = now
          }
        }
      } finally {
        await reader.cancel().catch(() => {})
      }
      if (!valid()) return
      if (offset !== bytes.length) throw Error(tr('下载未完成，请重试'))
      hash.update(bytes)
      const part = new Blob([bytes])
      const next: Pin = { ...pin, digest, done: end + 1 }
      let written = false
      await write(['bytes', 'pins'], (store) => {
        if (!valid()) return
        store('bytes').put(part, byteKey(pin) + String(pin.done).padStart(12, '0'))
        store('pins').put(next, pin.key)
        written = true
      })
      // Going offline can abort the request while IndexedDB commits the chunk.
      // Keep the resume offset in sync with disk unless this pin was replaced.
      if (!written || !current()) return
      pin = next
      pins.set(row.id, pin)
    }
    if (!valid()) return
    const sum = Array.from(hash.digest(), (b) => b.toString(16).padStart(2, '0')).join('')
    if (sum !== pin.digest) {
      await start(row)
      throw Error(tr('文件校验失败，已清除未完成的副本'))
    }
    const done = { ...pin, complete: true }
    await write(['pins'], (store) => {
      if (valid()) store('pins').put(done, pin.key)
    })
    if (valid()) {
      pins.set(row.id, done)
      say(tr('离线可用 · ') + row.name)
    }
  }

  function pump() {
    if (!available() || !connected.value || loading.value) return
    for (const [id, pin] of pins) {
      if (jobs.size >= 2) break
      const row = entry(id)
      if (!row || row.trashed || jobs.has(id) || errors.has(id) || (matches(row, pin) && pin.complete))
        continue
      const controller = new AbortController()
      jobs.set(id, controller)
      void transfer(row, controller.signal)
        .catch((error) => {
          if (controller.signal.aborted || !available()) return
          if (interrupted(error)) {
            disconnected()
            return
          }
          if (error instanceof DOMException) storageError()
          const message = error instanceof Error ? error.message : tr('请重试')
          errors.set(id, message)
          say(message)
        })
        .finally(() => {
          jobs.delete(id)
          received.delete(id)
          pump()
        })
    }
  }
  async function toggle(row: FileEntry) {
    if (pins.has(row.id)) {
      await remove(row)
      say(tr('已移除本机副本，云端文件仍保留'))
    } else {
      if (!connected.value) throw Error(tr('请联网后再保留离线副本'))
      await start(row)
      pump()
    }
  }
  function retry(row: FileEntry) {
    errors.delete(row.id)
    pump()
  }

  void all<Pin>('pins', scope + 'f/')
    .then((items) => {
      if (!available()) return
      for (const item of items) pins.set(item.file, item)
    })
    .catch(storageError)
    .finally(() => {
      loading.value = false
    })
  watch([entries, connected, loading, pulse, ready], ([, online, busy, , initialized], previous) => {
    if (!available() || busy || !initialized) return
    if (!online) for (const job of jobs.values()) job.abort()
    if (online && (!previous[1] || previous[3] !== pulse.value)) errors.clear()
    for (const [id, pin] of pins) {
      const row = entry(id)
      if (!row || row.trashed || pin.key !== path(row)) {
        jobs.get(id)?.abort()
        pins.delete(id)
        errors.delete(id)
        received.delete(id)
        forgetUrl(id)
        continue
      }
      if (!matches(row, pin)) {
        jobs.get(id)?.abort()
        errors.delete(id)
        received.delete(id)
      }
      if (online || !matches(row, pin)) forgetUrl(id)
      else void prepareUrl(row, pin).catch(storageError)
    }
    pump()
  })
  onBeforeUnmount(() => {
    alive = false
    for (const job of jobs.values()) job.abort()
    for (const id of urls.keys()) forgetUrl(id)
  })
  return { prepared, status, url, download, toggle, pins, errors, retry, loading, transfers }
}
