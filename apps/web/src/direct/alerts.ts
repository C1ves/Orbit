import { watch } from 'vue'
import { clearNotificationFor, notifyMessages } from '../desktop/notifications'
import { directRows } from './direct'

// Only a new, still-unread incoming message from an existing conversation
// can raise a banner. No peer id, message, or handle is sent to Windows.
export function useDirectAlerts() {
  watch(
    directRows,
    (rows, before) => {
      const latest = new Map(before.map((r) => [r.peer.id, r.last?.id ?? 0]))
      const peers = new Set(rows.map((r) => r.peer.id))
      if (!rows.some((r) => r.unread) || before.some((r) => !peers.has(r.peer.id))) {
        clearNotificationFor('direct')
      }
      const arrived = rows.filter((r) => r.latestUnread > (latest.get(r.peer.id) ?? Infinity))
      if (arrived.length) notifyMessages({ unread: arrived.length, mentions: 0 }, 'direct')
    },
    { flush: 'sync' },
  )
}
