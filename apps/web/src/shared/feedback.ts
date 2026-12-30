import { tr, locale, dateFormatter } from '../i18n'
import { ref } from 'vue'
type Decision = {
  tone?: 'primary' | 'danger'
  title: string
  action: string
  description: string
  subject?: string
}
export const decision = ref<Decision>()
let settle: ((confirmed: boolean) => void) | undefined
export function finishDecision(confirmed = false) {
  decision.value = undefined
  settle?.(confirmed)
  settle = undefined
}
export function confirmAction(next: Decision) {
  finishDecision()
  decision.value = next
  return new Promise<boolean>((resolve) => {
    settle = resolve
  })
}
export const today = () =>
  new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(new Date())
const clock = dateFormatter({ hour: '2-digit', minute: '2-digit', hour12: false })
export function shortTime(value: string) {
  const date = new Date(value),
    now = new Date()
  if (date.toDateString() === now.toDateString()) return clock.format(date)
  now.setDate(now.getDate() - 1)
  return date.toDateString() === now.toDateString()
    ? tr('昨天')
    : date.getMonth() + 1 + '/' + date.getDate()
}
export const dateTime = (s: string) =>
  new Date(s).toLocaleString(locale.value, {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
export const toast = ref('')
let timer: ReturnType<typeof setTimeout>
export function say(msg: string) {
  undoAction.value = undefined
  toast.value = msg
  clearTimeout(timer)
  timer = setTimeout(() => (toast.value = ''), 3800)
}
export function errorMessage(e: unknown) {
  if (
    !(e instanceof Error) ||
    /failed to fetch|load failed|networkerror|network request failed/i.test(e.message)
  ) {
    return navigator.onLine ? tr('连接中断，请重试') : tr('网络已断开，恢复连接后再试')
  }
  return tr(e.message)
}
export async function attempt(fn: () => Promise<unknown>) {
  try {
    await fn()
  } catch (e) {
    say(errorMessage(e))
  }
}

export const undoAction = ref<() => Promise<void>>()
export function offer(msg: string, fn: () => Promise<void>) {
  say(msg)
  clearTimeout(timer)
  undoAction.value = async () => {
    undoAction.value = undefined
    toast.value = ''
    await attempt(fn)
  }
  timer = setTimeout(() => {
    toast.value = ''
    undoAction.value = undefined
  }, 7000)
}
