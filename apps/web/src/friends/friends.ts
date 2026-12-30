import { tr } from '../i18n'
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { accountLabel, accountNamePattern, type FriendBook, type Person } from '@orbit/contracts'
import { me } from '../auth/session'
import { dropDirectPeer, refreshDirect } from '../direct/direct'
import { friendsTick, messagesOnline, profileTick } from '../messages/inbox'
import { api, HttpError } from '../shared/api'
import { confirmAction, errorMessage, say } from '../shared/feedback'

export const book = shallowRef<FriendBook>()
export const friendCount = computed(() => book.value?.incoming.length ?? 0)
export const friendError = ref('')
export const friendBusy = ref(false)
export const friendSaving = ref(false)

let request: AbortController | undefined
let saving: AbortController | undefined
let timer: number | undefined
let again = false
let running = false

function cancelRead() {
  request?.abort()
  request = undefined
  again = false
  window.clearTimeout(timer)
  timer = undefined
  friendBusy.value = false
}

async function load() {
  timer = undefined
  const uid = me.value?.user.id
  if (!running || !uid || !messagesOnline.value) return
  const job = new AbortController()
  request = job
  friendBusy.value = true
  const timeout = window.setTimeout(() => job.abort('timeout'), 15000)
  try {
    const result = await api<FriendBook>('/friends', undefined, 'GET', job.signal)
    job.signal.throwIfAborted()
    if (request !== job || me.value?.user.id !== uid || !messagesOnline.value) return
    book.value = result
    friendError.value = ''
  } catch (e) {
    if (request !== job) return
    book.value = undefined
    friendError.value =
      e instanceof HttpError && e.status === 404
        ? tr('当前服务尚未启用好友功能')
        : tr('无法同步好友，请稍后重试')
  } finally {
    window.clearTimeout(timeout)
    if (request === job) {
      request = undefined
      friendBusy.value = false
      if (again) {
        again = false
        refreshFriends()
      }
    }
  }
}
export function refreshFriends() {
  if (!running || !me.value || !messagesOnline.value) return
  if (request) again = true
  else timer ??= window.setTimeout(() => void load(), 40)
}

export function useFriends() {
  running = true
  function reset() {
    cancelRead()
    saving?.abort()
    saving = undefined
    friendSaving.value = false
    book.value = undefined
    friendError.value = ''
  }
  watch(
    [() => me.value?.user.id, messagesOnline],
    () => {
      reset()
      refreshFriends()
    },
    { flush: 'sync', immediate: true },
  )
  watch(friendsTick, refreshFriends)
  onBeforeUnmount(() => {
    running = false
    reset()
  })
}

const success = {
  get request() {
    return tr('好友申请已发送')
  },
  get accept() {
    return tr('已添加好友，可以开始对话了')
  },
  get decline() {
    return tr('已拒绝好友申请')
  },
  get cancel() {
    return tr('已撤销好友申请')
  },
  get remove() {
    return tr('已删除好友')
  },
  get block() {
    return tr('已屏蔽此人')
  },
  get unblock() {
    return tr('已取消屏蔽')
  },
}
export type FriendAction = keyof typeof success
const confirm = {
  remove: ['删除好友', '双方将无法私信或查看对话。重新成为好友后，可以继续查看之前的对话。'],
  block: ['屏蔽此人', '将解除好友关系并取消申请。对方无法再添加你或发私信，共同项目不受影响。'],
  unblock: ['取消屏蔽', '对方可以再次发送好友申请。你们需要重新添加好友才能私信。'],
} as const

export function friendName(input: string) {
  return input.trim().replace(/^@/, '')
}

export async function changeFriend(action: FriendAction, peer: Person | string, id?: number) {
  const viewer = me.value?.user
  if (!viewer || friendSaving.value || !messagesOnline.value) return
  const name = typeof peer === 'string' ? friendName(peer) : peer.name
  if (action === 'request') {
    if (name.length > 24 || !accountNamePattern.test(name)) return tr('请输入对方的完整用户名')
    if (name.toLowerCase() === viewer.name.toLowerCase()) return tr('这是你自己的用户名')
  }
  if (typeof peer !== 'string' && (action === 'remove' || action === 'block' || action === 'unblock')) {
    const [label, description] = confirm[action].map((x) => tr(x))
    if (
      !(await confirmAction({
        title: label + '？',
        subject: accountLabel(peer),
        action: label,
        description,
        tone: action === 'unblock' ? 'primary' : 'danger',
      }))
    )
      return
  }
  if (me.value?.user.id !== viewer.id || !messagesOnline.value || friendSaving.value) return
  const path =
    action === 'request'
      ? '/friends/requests'
      : action === 'accept' || action === 'decline' || action === 'cancel'
        ? '/friends/requests/' + id + '/' + action
        : '/friends/' + (peer as Person).id + '/' + action
  const job = new AbortController()
  saving = job
  friendSaving.value = true
  const timeout = window.setTimeout(() => job.abort('timeout'), 20000)
  try {
    await api(path, action === 'request' ? { name } : {}, 'POST', job.signal)
    if (saving !== job) return
    if (typeof peer !== 'string' && (action === 'block' || action === 'remove')) {
      dropDirectPeer(peer.id)
      profileTick.value++
    } else if (action === 'accept') refreshDirect()
    say(success[action])
    return ''
  } catch (e) {
    if (saving === job) return job.signal.aborted ? tr('请求超时，请核对好友状态') : errorMessage(e)
  } finally {
    window.clearTimeout(timeout)
    if (saving === job) {
      // A request that began before this write cannot reintroduce the old relationship.
      cancelRead()
      void load()
      saving = undefined
      friendSaving.value = false
    }
  }
}

export const conversation = (uid: number) => ({
  name: 'home',
  query: { tab: 'direct', peer: String(uid) },
})
