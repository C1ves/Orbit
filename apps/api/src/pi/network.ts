import dns from 'node:dns'
import { isIP, type LookupFunction } from 'node:net'
import ipaddr from 'ipaddr.js'
import undici from 'undici'
import { check, Problem } from '../db.ts'

function externalAddress(address: string) {
  if (!isIP(address)) return false
  const ip = ipaddr.parse(address)
  return ip.range() === 'unicast' && (ip.kind() === 'ipv4' || (ip.toByteArray()[0] & 0xe0) === 0x20)
}

export function externalHost(name: string) {
  const host = name.replace(/^\[|\]$/g, '')
  if (isIP(host)) return externalAddress(host)
  return (
    host.includes('.') &&
    !host.endsWith('.') &&
    !/(^|\.)(localhost|local|lan|internal|home\.arpa)$/.test(host)
  )
}

export function trustedHosts() {
  const entries = (process.env.PI_TRUSTED_HOSTS ?? 'api.deepseek.com')
    .split(',')
    .map((s) => s.trim().toLowerCase())
  return [
    ...new Set(
      entries.filter((host) => {
        const url = URL.parse('https://' + host)
        return url && url.host === host && externalHost(url.hostname)
      }),
    ),
  ]
}

export function baseURL(value: string, allowed?: string[] | null) {
  if (!value) return ''
  const url = URL.parse(value)
  check(
    url &&
      /^https:\/\//i.test(value) &&
      !/[\\\s?#@]/.test(value) &&
      url.protocol === 'https:' &&
      trustedHosts().includes(url.host) &&
      (!allowed || allowed.includes(url.host)) &&
      externalHost(url.hostname) &&
      !url.username &&
      !url.password,
    400,
    '只允许部署者信任的公网 HTTPS 地址',
  )
  const path = url.pathname.replace(/\/+$/, '')
  check(
    !/\/(chat\/completions|messages|responses)$/i.test(path),
    400,
    '请填写 Base URL，不包含具体接口路径',
  )
  return url.origin + path
}

// Resolve in the socket's own lookup, not before fetch. The connector can
// only dial these exact addresses, even if a later DNS answer would differ.
export const modelLookup: LookupFunction = (hostname, options, done) => {
  dns.lookup(hostname, { ...options, all: true }, (error, addresses) => {
    if (error) return done(error, '')
    if (!addresses.length || !addresses.every((a) => externalAddress(a.address)))
      return done(new ModelConnectionError('blocked'), '')
    if (options.all) return done(null, addresses)
    done(null, addresses[0].address, addresses[0].family)
  })
}

// The dispatcher and fetch must share Undici's handler ABI. Node can bundle
// a different major version from the one installed by this workspace.
export const modelTransport = new undici.Agent({ connect: { lookup: modelLookup } })

export const connectionMessages = {
  blocked: '模型地址不在允许的公网范围内',
  transport: '服务器请求组件不兼容，请联系平台管理员更新服务',
  dns: '无法解析模型服务域名，请检查接口地址和服务器 DNS',
  tls: '模型服务证书验证失败，请检查接口地址和证书',
  timeout: '连接模型服务超时，请稍后重试',
  network: '无法连接模型服务，请检查接口地址和服务器网络',
  401: '模型服务拒绝了 API Key（401），请检查项目密钥',
  402: '模型服务余额不足或计费受限（402）',
  403: '模型服务拒绝访问（403），请检查账号和模型权限',
  429: '模型服务请求过于频繁（429），请稍后重试',
} as const

// Only allow fixed messages through to conversations, metrics and audit logs.
export class ModelConnectionError extends Problem {
  constructor(kind: keyof typeof connectionMessages) {
    super(502, connectionMessages[kind])
    if (kind === 'timeout') this.name = 'TimeoutError'
  }
}

function connectionError(error: unknown) {
  const cause = error instanceof Error && error.cause instanceof Error ? error.cause : error
  if (cause instanceof ModelConnectionError) return cause
  const code = String((cause as NodeJS.ErrnoException | undefined)?.code ?? '')
  if (code === 'UND_ERR_INVALID_ARG' && /onRequestStart/.test(String(cause)))
    return new ModelConnectionError('transport')
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return new ModelConnectionError('dns')
  if (/CERT|TLS|SSL|UNABLE_TO_VERIFY|SELF_SIGNED/.test(code)) return new ModelConnectionError('tls')
  if (/TIMEOUT|ETIMEDOUT/.test(code) || (cause instanceof Error && cause.name === 'TimeoutError'))
    return new ModelConnectionError('timeout')
  return new ModelConnectionError('network')
}

export const modelFetch: typeof fetch = async (input, init) => {
  // SDKs normally send JSON strings. A native Request cannot be passed to a
  // different fetch implementation by identity. Forward its fields instead.
  const req =
    input instanceof Request || (init?.body != null && typeof init.body !== 'string')
      ? new Request(input, init)
      : undefined
  const signal = req?.signal ?? init?.signal
  const options: undici.RequestInit = {
    method: req?.method ?? init?.method,
    headers: req ? [...req.headers] : init?.headers && [...new Headers(init.headers)],
    body: req ? req.body : typeof init?.body === 'string' ? init.body : null,
    duplex: 'half',
    signal,
    redirect: 'error',
    dispatcher: modelTransport,
  }
  const url = req?.url ?? String(input)
  let retry = !req && typeof options.body === 'string'
  for (;;) {
    signal?.throwIfAborted()
    try {
      const res = await undici.fetch(url, options)
      // Adapt the response at the SDK boundary without buffering its SSE stream.
      return new Response(res.body as ReadableStream<Uint8Array> | null, {
        status: res.status,
        statusText: res.statusText,
        headers: [...res.headers],
      })
    } catch (error) {
      signal?.throwIfAborted()
      const cause = error instanceof TypeError ? (error.cause as NodeJS.ErrnoException) : undefined
      // A connection timeout happens before writing the request. Never replay
      // a sent request or a stream, even when its response was interrupted.
      if (!retry || cause?.code !== 'UND_ERR_CONNECT_TIMEOUT') throw connectionError(error)
      retry = false
    }
  }
}
