import { tr } from '../i18n'
import { computed, readonly, ref, watch } from 'vue'
import { me } from '../auth/session'
import { say } from '../shared/feedback'
import { connected, desktop } from './status'

// The Windows host installs this marker only after it has taken over the
// WebView2 notification event. Ordinary browsers never request permission.
const shell =
  desktop &&
  window.isSecureContext &&
  (window as Window & { __orbitShellNotifications?: boolean }).__orbitShellNotifications === true &&
  typeof window.Notification === 'function'

const enabled = ref(false)
export const notificationSupported = computed(() => shell && Notification.permission !== 'denied')
export const notificationsEnabled = readonly(enabled)

let release: (() => void) | undefined
let openMessages: (() => void) | undefined
let operation = 0
type Source = 'project' | 'direct'
let active: { notice: Notification; mention: boolean; shown: boolean; source: Source } | undefined

// WebView2 already separates origins. Store only opt-in, under the account's
// key. An explicit desktop logout wipes orbit-* keys, including this one.
const preference = (uid: number) => 'orbit-message-notifications:' + uid

export function clearNotificationFor(source: Source) {
  if (active?.source === source) clearMessageNotifications()
}

function clearMessageNotifications() {
  const pending = active
  active = undefined
  pending?.notice.close()
}

async function enable(uid: number, restore: boolean) {
  const ticket = ++operation
  try {
    // Permission lasts for this document only. A delayed approval must not
    // switch on alerts for another user or override a more recent opt-out.
    const granted =
      Notification.permission === 'granted' || (await Notification.requestPermission()) === 'granted'
    if (ticket !== operation || me.value?.user.id !== uid) return
    if (!granted) throw new Error()
    if (!restore) localStorage.setItem(preference(uid), '1')
    enabled.value = true
  } catch {
    if (ticket !== operation) return
    enabled.value = false
    if (!restore) say(tr('无法启用系统通知，请检查客户端权限和本机存储。'))
  }
}

export async function setNotificationsEnabled(value: boolean) {
  const uid = me.value?.user.id
  if (!uid || !shell || !openMessages) return
  if (value) return enable(uid, false)
  operation++
  enabled.value = false
  clearMessageNotifications()
  try {
    localStorage.removeItem(preference(uid))
  } catch {
    say(tr('本次已关闭通知，无法将设置保存到本机。'))
  }
}

export function configureNotifications(onOpen: () => void) {
  release?.()
  if (!shell) return () => {}
  openMessages = onOpen
  const reset = () => {
    operation++
    enabled.value = false
    clearMessageNotifications()
  }
  const account = watch(
    () => me.value?.user.id,
    (uid) => {
      reset()
      if (!uid) return
      try {
        if (localStorage.getItem(preference(uid)) === '1') void enable(uid, true)
      } catch {
        // If a stored opt-in cannot be read, remain off.
      }
    },
    { immediate: true, flush: 'sync' },
  )
  const access = watch(
    () =>
      connected.value &&
      me.value?.projects
        .map((p) => [p.publicId, p.access_epoch, p.epoch].join('/'))
        .sort()
        .join(':'),
    clearMessageNotifications,
    { flush: 'sync' },
  )
  window.addEventListener('pagehide', clearMessageNotifications)
  const cleanup = () => {
    if (cleanup !== release) return
    release = openMessages = undefined
    account()
    access()
    window.removeEventListener('pagehide', clearMessageNotifications)
    reset()
  }
  release = cleanup
  return cleanup
}

export function notifyMessages(info: { unread: number; mentions: number }, source: Source = 'project') {
  if (!shell || !enabled.value || !connected.value || !me.value || !openMessages) return
  if (!(info.unread > 0)) return clearNotificationFor(source)
  const mention = info.mentions > 0
  // One generic banner at a time. A mention may replace a quieter alert.
  if (active?.shown && (active.mention || !mention)) return
  clearMessageNotifications()
  const uid = me.value.user.id
  try {
    const notice = new Notification('Orbit', {
      body: mention ? tr('有人提到了你') : tr('你有新消息'),
      tag: 'orbit-messages',
      silent: true,
    })
    active = { notice, mention, shown: false, source }
    notice.onshow = () => {
      if (active?.notice === notice) active.shown = true
    }
    notice.onclose = notice.onerror = () => {
      if (active?.notice === notice) active = undefined
    }
    notice.onclick = (event) => {
      event.preventDefault()
      if (
        !event.isTrusted ||
        active?.notice !== notice ||
        !enabled.value ||
        !connected.value ||
        me.value?.user.id !== uid
      )
        return
      active = undefined
      openMessages?.()
    }
  } catch {
    // Delivery is best effort. The server's unread state remains authoritative.
  }
}
