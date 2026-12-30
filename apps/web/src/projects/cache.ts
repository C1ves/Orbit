import { nextTick, watch } from 'vue'
import type { Identity } from '@orbit/contracts'
import { me } from '../auth/session'
import { discardUploads } from '../files/journal'

const perProject = ['board', 'order', 'files', 'recent', 'editor', 'canvas', 'doc', 'side']
function removeFrom(store: Storage, uid: number, p: number) {
  const route = 'orbit-route-' + uid
  if (store.getItem(route)?.startsWith('/' + p + '/')) store.removeItem(route)
  store.removeItem(route + ':' + p)
  const marker = ':' + uid + ':' + p
  const draft = new RegExp(
    '^orbit-(?:draft-|result:)' + uid + '(?:\\.\\d+\\.\\d+)?/projects/' + p + '(?:/|:|$)',
  )
  const chat = new RegExp('^orbit-chat:' + uid + '(?:\\.\\d+\\.\\d+)?:' + p + '(?::|$)')
  const prefixes = perProject.map((type) => 'orbit-' + type + marker)
  for (const key of Object.keys(store)) {
    if (chat.test(key) || draft.test(key) || prefixes.some((k) => key === k || key.startsWith(k + ':')))
      store.removeItem(key)
  }
}

// One record per browser profile and per tab. A tab can have a private
// draft even after another tab has already removed the localStorage entry.
function reconcile(identity: Identity, store: Storage) {
  const uid = identity.user.id
  const prefix = 'orbit-access:' + uid + ':'
  const seen = new Map(identity.projects.map((p) => [p.id, p]))
  const previous = Object.keys(store).filter((key) => key.startsWith(prefix))
  for (const marker of previous) {
    const p = Number(marker.slice(prefix.length))
    const current = seen.get(p)
    const before = store.getItem(marker)
    const membership = Number(before?.split(':')[0])
    if (!current || current.access_epoch !== membership) {
      removeFrom(store, uid, p)
      // Some editors persist presentation state while unmounting.
      if (!current) void nextTick(() => removeFrom(store, uid, p))
    }
    if (!current || before !== current.access_epoch + ':' + current.epoch) {
      // Desktop can export queued files across an archive boundary. A lost
      // membership still clears all of that member's older generations.
      if (store === localStorage && import.meta.env.MODE !== 'desktop')
        void discardUploads('orbit-files:' + uid + ':' + p + ':' + before)
      if (!current) store.removeItem(marker)
    }
  }
  for (const p of identity.projects) {
    const marker = prefix + p.id
    const value = p.access_epoch + ':' + p.epoch
    if (store.getItem(marker) !== value) store.setItem(marker, value)
  }
}
export function useProjectCache() {
  watch(
    me,
    (identity) => {
      if (!identity) return
      reconcile(identity, localStorage)
      reconcile(identity, sessionStorage)
    },
    { immediate: true, flush: 'sync' },
  )
}
