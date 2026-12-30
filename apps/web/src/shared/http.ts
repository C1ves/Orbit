import { tr } from '../i18n'
import { randomUUID } from './browser'
import { me } from '../auth/session'
import { roomIdentity } from '@orbit/contracts'
import { say } from './feedback'
export const tabId = randomUUID()
export class HttpError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}
export function headersFor(body?: unknown, path = '') {
  const headers: Record<string, string> = { 'x-orbit': '1', 'x-orbit-tab': tabId }
  if (me.value) headers['x-orbit-user'] = String(me.value.user.id)
  const p = Number(path.match(/^\/projects\/(\d+)(?:\/|$)/)?.[1])
  const project = p && me.value?.projects.find((project) => project.id === p)
  if (project && me.value) headers['x-orbit-membership'] = roomIdentity(me.value.user.id, project)
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  return headers
}
export async function send<T = any>(
  path: string,
  body?: unknown,
  method = body === undefined ? 'GET' : 'POST',
  signal?: AbortSignal,
  repeat = false,
  inspect?: (response: Response) => void,
): Promise<T> {
  const account = me.value?.user.id
  const headers = headersFor(body, method === 'GET' ? '' : path)
  const res = await fetch('/api' + path, { method, headers, body: JSON.stringify(body), signal })
  inspect?.(res)
  const data = await res.json().catch(() => {
    throw new HttpError(res.status, res.ok ? tr('服务端返回了无法识别的内容') : tr('云端服务暂时不可用'))
  })
  if (!res.ok) {
    if (
      res.status === 428 &&
      !repeat &&
      account &&
      me.value?.user.id === account &&
      !path.startsWith('/account/') &&
      !signal?.aborted
    ) {
      const { reauthenticate } = await import('../auth/reauth')
      if (
        (await reauthenticate({ force: true })) &&
        me.value?.user.id === account &&
        !signal?.aborted &&
        headers['x-orbit-membership'] === headersFor(body, path)['x-orbit-membership']
      )
        return send<T>(path, body, method, signal, true, inspect)
      throw new HttpError(428, tr('未完成身份验证'))
    }
    if (
      res.status === 401 &&
      me.value &&
      me.value.user.id === account &&
      !path.startsWith('/auth/') &&
      (path === '/account/heartbeat' || !path.startsWith('/account/'))
    ) {
      me.value = undefined
      say(tr('登录已过期，请重新登录'))
    }
    throw new HttpError(res.status, tr(data.message || '') || tr('操作失败'))
  }
  return data
}
