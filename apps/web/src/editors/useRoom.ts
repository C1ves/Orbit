import { tr } from '../i18n'
import { onBeforeUnmount, ref, shallowRef, computed, watch } from 'vue'
import * as Y from 'yjs'
import { HocuspocusProvider, HocuspocusProviderWebsocket, WebSocketStatus } from '@hocuspocus/provider'
import { roomIdentity, color, type User } from '@orbit/contracts'
import { user } from '../auth/session'
import { board, refresh } from '../projects/data'
import { unsaved, waitForRoomSave } from '../projects/panels'
import { attempt } from '../shared/feedback'
import { connected, desktop, offline as unavailable, pulse, storageError } from '../desktop/status'
import { activeScope } from '../desktop/session'
import { append, checkpoint, describe, hydrate, own, exportCopy as saveRoomCopy } from '../desktop/rooms'
export type Peer = {
  user: User
  cursor?: { anchor: Y.RelativePosition; head: Y.RelativePosition }
  point?: { x: number; y: number }
  drag?: { id: string; x: number; y: number }
}
export function useRoom(resource: number) {
  const doc = new Y.Doc(),
    peers = shallowRef<Peer[]>([])
  const ready = ref(false),
    online = ref(false),
    saved = ref(false),
    failed = ref(false),
    denied = ref(false),
    pending = ref(true)
  const dirty = ref(false)
  let suspended = false
  let ticket = 0,
    closed = false
  const self = user.value,
    project = board.value!.project.id
  const url = (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/collab'
  const resourceRow = board.value!.resources.find((row) => row.id === resource)!
  const local = desktop ? describe(self.id, board.value!.project, resourceRow) : undefined
  const release = local && own(local.key)
  const transport = desktop ? new HocuspocusProviderWebsocket({ url, autoConnect: false }) : undefined
  let loading = !!local,
    lastWrite = 0
  const diskFailure = ref(false),
    committing = ref(false)
  function persist(confirmed: boolean) {
    if (!local || closed || !activeScope(local.key)) return
    void checkpoint(local, doc, resourceRow.revision ?? 0, confirmed).catch(storageError)
  }
  const provider = new HocuspocusProvider({
    ...(transport ? { websocketProvider: transport } : { url }),
    name: project + ':' + resource,
    token: roomIdentity(self.id, board.value!.project),
    document: doc,
    onSynced({ state }) {
      if (closed || !state) return
      ready.value = true
      online.value = true
      denied.value = false
      if (local) persist(false)
      if (ticket > 0) void attempt(() => refresh(project))
      confirmSave()
    },
    onDisconnect() {
      online.value = false
      saved.value = false
      ticket++
      peers.value = []
      // Browser online can fire before the previous socket finishes closing.
      // Kick the suspended transport once its close handlers have completed.
      if (!desktop && suspended && navigator.onLine) queueMicrotask(reconnect)
    },
    onAuthenticationFailed() {
      denied.value = true
      if (import.meta.env.MODE === 'desktop') void import('../desktop/sync').then((m) => m.verify(false))
    },
    onUnsyncedChanges({ number }) {
      pending.value = number > 0
      if (!pending.value) confirmSave()
    },
    onAwarenessChange({ states }) {
      peers.value = states.filter((s) => s.clientId !== doc.clientID && s.user) as unknown as Peer[]
    },
    onStateless({ payload }) {
      const [status, n] = payload.split(':')
      if (closed || Number(n) !== ticket || !online.value || pending.value) return
      failed.value = status === 'failed'
      if (status === 'saved') {
        if (
          local &&
          dirty.value &&
          (provider.authorizedScope !== 'read-write' || !activeScope(local.key))
        )
          return
        persist(true)
        saved.value = true
        dirty.value = false
        unsaved.value = false
      }
    },
  })
  provider.setAwarenessField('user', {
    ...self,
    color: color(self.id),
    colorLight: color(self.id) + '33',
  })
  function confirmSave() {
    if (!closed && online.value && !pending.value && !saved.value) provider.sendStateless(String(ticket))
  }
  doc.on('update', (update: Uint8Array, origin: unknown) => {
    if (closed || loading) return
    saved.value = false
    ticket++
    if (origin !== provider) {
      dirty.value = true
      unsaved.value = true
    }
    if (local) {
      const authored = origin !== provider
      const seq = authored ? ++lastWrite : lastWrite
      if (authored) committing.value = true
      void append(local, update, authored)
        .then(() => {
          if (closed || !authored || seq !== lastWrite) return
          committing.value = false
          if (!diskFailure.value) unsaved.value = false
        })
        .catch(() => {
          if (closed) return
          diskFailure.value = true
          committing.value = false
          storageError()
        })
    }
  })
  // A REST reference may only point to an item already received by this room.
  async function waitForSync() {
    if (pending.value && online.value) {
      await new Promise<void>((resolve) => {
        const stop = watch([pending, online], () => {
          if (!pending.value || !online.value) finish()
        })
        const timer = setTimeout(finish, 6000)
        function finish() {
          clearTimeout(timer)
          stop()
          resolve()
        }
      })
    }
    if (closed || !online.value || pending.value || board.value?.project.id !== project)
      throw Error(tr('内容尚未同步，请恢复连接后重试'))
  }
  function offline() {
    suspended = true
    online.value = false
    peers.value = []
    saved.value = false
    if (transport) {
      ticket++
      provider.detach()
      provider.synced = false
      transport.disconnect()
    } else provider.disconnect()
  }
  function reconnect() {
    if (closed || loading || !suspended) return
    if (transport && local) {
      if (!connected.value || !activeScope(local.key)) return
      suspended = false
      pending.value = true
      provider.attach()
      void transport.connect()
      return
    }
    if (
      !navigator.onLine ||
      provider.configuration.websocketProvider.status === WebSocketStatus.Connected
    )
      return
    suspended = false
    void provider.connect()
  }
  if (local) {
    suspended = true
    watch(connected, (value) => (value ? reconnect() : offline()))
    watch(pulse, () => {
      if (!online.value && connected.value && !closed) {
        offline()
        reconnect()
      }
    })
    void hydrate(doc, local.key, provider)
      .then((cached) => {
        if (closed || !activeScope(local.key)) return
        ready.value = cached.ready
        dirty.value = cached.dirty
      })
      .catch(() => {
        storageError()
        diskFailure.value = true
      })
      .finally(() => {
        loading = false
        reconnect()
      })
  } else {
    window.addEventListener('offline', offline)
    window.addEventListener('online', reconnect)
  }
  const timer = setInterval(confirmSave, 450)
  // A socket acknowledgement can precede the durable snapshot. Give an
  // ordinary in-flight save a chance to finish before warning on navigation.
  async function settleSave() {
    if (closed || !online.value || failed.value || !dirty.value) return
    confirmSave()
    await new Promise<void>((resolve) => {
      const stop = watch([dirty, online, failed], () => {
        if (!dirty.value || !online.value || failed.value) finish()
      })
      const timeout = setTimeout(finish, 1600)
      function finish() {
        stop()
        clearTimeout(timeout)
        resolve()
      }
    })
  }
  waitForRoomSave.value = settleSave
  const status = computed(() =>
    local && diskFailure.value && dirty.value
      ? tr('本机保存失败，请导出')
      : local && committing.value && !online.value
        ? tr('正在保存到本机…')
        : local && unavailable.value
          ? ready.value
            ? dirty.value
              ? tr('已存本机 · 待同步')
              : tr('离线副本')
            : tr('尚未缓存，请联网打开')
          : denied.value
            ? tr('无访问权限')
            : !online.value
              ? ready.value
                ? dirty.value
                  ? tr('离线 · 修改待同步')
                  : tr('连接中断，正在重连')
                : tr('连接中…')
              : failed.value
                ? tr('保存失败')
                : pending.value
                  ? tr('同步中…')
                  : saved.value
                    ? board.value?.project.archived
                      ? tr('只读')
                      : tr('已保存')
                    : tr('正在保存'),
  )
  onBeforeUnmount(() => {
    if (waitForRoomSave.value === settleSave) waitForRoomSave.value = undefined
    closed = true
    online.value = false
    window.removeEventListener('offline', offline)
    window.removeEventListener('online', reconnect)
    clearInterval(timer)
    provider.destroy()
    transport?.destroy()
    release?.()
    doc.destroy()
    unsaved.value = false
  })
  function exportCopy() {
    if (!local || loading || closed) return
    void attempt(async () => saveRoomCopy(local, doc))
  }
  return {
    doc,
    provider,
    waitForSync,
    ready,
    peers,
    status,
    saved,
    online,
    failed,
    exportCopy,
    diskFailure: computed(() => diskFailure.value && dirty.value),
  }
}
export type Room = ReturnType<typeof useRoom>
