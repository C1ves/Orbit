import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { isIPv4 } from 'node:net'
import type { FastifyRequest } from 'fastify'

const env = process.env
const directory = env.ORBIT_KEYS_DIR

// Also runs for administrative commands in a container. These values never
// appear in Compose configuration, inspect output, or the web build.
if (directory) {
  const read = (file: string) => readFileSync(join(directory, file), 'utf8').trim()
  const db = read('database')
  const mfa = read('mfa')
  const pi = read('pi')
  const valid = (key: string) =>
    /^[A-Za-z0-9+/]{43}=$/.test(key) && Buffer.from(key, 'base64').toString('base64') === key
  if (!/^[0-9a-f]{64}$/.test(db) || !valid(mfa) || !valid(pi) || pi === mfa)
    throw Error('Orbit 密钥卷无效，请恢复原有 keys 卷')
  env.DATABASE_URL = 'postgres://orbit:' + db + '@db:5432/orbit'
  env.ORBIT_MFA_KEY = mfa
  env.PI_MASTER_KEY = pi
}

function localOrigins(port: string, bind = '127.0.0.1') {
  if (!isIPv4(bind)) throw Error('ORBIT_HOST 应为 IPv4 地址，如 127.0.0.1 或 0.0.0.0')
  if (!/^[1-9]\d{0,4}$/.test(port) || Number(port) > 65535) throw Error('端口应为 1 到 65535 的整数')
  const hosts = bind === '0.0.0.0' || bind === '127.0.0.1' ? ['127.0.0.1', 'localhost'] : [bind]
  return hosts.map((host) => new URL('http://' + host + ':' + port).origin)
}

export function originsFor(settings: NodeJS.ProcessEnv) {
  const local = settings.ORBIT_KEYS_DIR
    ? localOrigins(settings.ORBIT_PORT || '4380', settings.ORBIT_HOST || '127.0.0.1')
    : undefined
  const address = settings.ORBIT_ORIGIN?.trim()
  if (address) {
    const url = URL.parse(address)
    if (
      !/^https?:\/\/[^/?#@\s\\]+\/?$/i.test(address) ||
      !url ||
      !['http:', 'https:'].includes(url.protocol) ||
      url.port === '0' ||
      url.hostname === '0.0.0.0' ||
      url.username ||
      url.password ||
      url.pathname !== '/' ||
      url.search ||
      url.hash
    )
      throw Error('ORBIT_ORIGIN 应为实际 HTTP 或 HTTPS 地址，可带端口，不含登录信息或路径')
    return [url.origin]
  }
  if (local) return local
  if (settings.ORIGINS) return settings.ORIGINS.split(',').map((origin) => origin.trim())
  return [...localOrigins(settings.PORT || '4310'), ...localOrigins(settings.WEB_PORT || '5173')]
}

// Trust the Docker host's gateway address without reserving or trusting a full subnet.
export function bridgeGateway(routes: string) {
  for (const row of routes.split('\n')) {
    const [, target, gateway, flags] = row.trim().split(/\s+/)
    if (target !== '00000000' || !(Number.parseInt(flags, 16) & 2) || !/^[0-9A-Fa-f]{8}$/.test(gateway))
      continue
    return Array.from(Buffer.from(gateway, 'hex')).reverse().join('.')
  }
}

function containerBridge() {
  try {
    return bridgeGateway(readFileSync('/proc/net/route', 'utf8'))
  } catch {
    return undefined
  }
}

// Direct connections never consume forwarded headers. Behind a reverse
// proxy use the configured address and trust only the adjacent proxy.
export function trustedProxies(settings = env) {
  if (settings.ORBIT_KEYS_DIR && !settings.ORBIT_ORIGIN?.trim()) return false
  if (settings.ORBIT_TRUST_PROXY)
    return settings.ORBIT_TRUST_PROXY.split(',').map((entry) => entry.trim())
  if (!settings.ORBIT_KEYS_DIR || !settings.ORBIT_ORIGIN?.trim().toLowerCase().startsWith('https:'))
    return false
  if (settings.ORBIT_HOST && settings.ORBIT_HOST !== '127.0.0.1')
    throw Error('HTTPS 代理应使用回环监听，或将 ORBIT_TRUST_PROXY 设置为代理地址')
  const bridge = containerBridge()
  if (!bridge) throw Error('无法检测 Docker 网关，请配置 ORBIT_TRUST_PROXY')
  return [bridge]
}

// The Docker host can have several addresses, including a public address
// translated by NAT. Auto-detect only literal IPv4 hosts on the published
// port. DNS names and proxy endpoints require a pinned ORBIT_ORIGIN.
export function siteResolver(origins: string[], settings = env) {
  const direct =
    !!settings.ORBIT_KEYS_DIR && !settings.ORBIT_ORIGIN?.trim() && settings.ORBIT_HOST === '0.0.0.0'
  const port = settings.ORBIT_PORT || '4380'
  return ({ protocol, host }: Pick<FastifyRequest, 'protocol' | 'host'>) => {
    if (!host || !/^(?:[a-z0-9.-]+|\[[a-f0-9:.]+\])(?::[0-9]{1,5})?$/i.test(host)) return
    if (protocol !== 'http' && protocol !== 'https') return
    const url = URL.parse(protocol + '://' + host)
    if (!url) return
    const authority = host.toLowerCase()
    const standard = protocol === 'http' ? '80' : '443'
    if (authority !== url.host && authority !== url.hostname + ':' + standard) return
    if (origins.includes(url.origin)) return url.origin
    if (
      direct &&
      protocol === 'http' &&
      isIPv4(url.hostname) &&
      url.hostname !== '0.0.0.0' &&
      (url.port || '80') === port
    )
      return url.origin
  }
}
