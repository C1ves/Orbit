import { send } from './http'
export { headersFor, HttpError, tabId } from './http'

export async function api<T = any>(
  path: string,
  body?: unknown,
  method = body === undefined ? 'GET' : 'POST',
  signal?: AbortSignal,
): Promise<T> {
  if (import.meta.env.MODE === 'desktop') {
    const { request } = await import('../desktop/sync')
    return request<T>(path, body, method, signal)
  }
  return send<T>(path, body, method, signal)
}
