import { existsSync } from 'node:fs'
const loopback = (host: string) =>
  ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(host.toLowerCase())
function localUrl(value: string) {
  return URL.canParse(value) && loopback(new URL(value).hostname)
}

// A TTY is necessary, but not sufficient. Do not route credentials through
// npm dev output forwarding, remote sessions, CI, containers or service logs.
export function privateTerminal(host: string) {
  const env = process.env
  return Boolean(
    process.stdin.isTTY &&
    process.stdout.isTTY &&
    process.stderr.isTTY &&
    env.NODE_ENV !== 'production' &&
    loopback(host) &&
    (!env.ORIGINS || env.ORIGINS.split(',').every(localUrl)) &&
    (!env.DATABASE_URL || localUrl(env.DATABASE_URL)) &&
    !env.CI &&
    !env.ORBIT_TRUST_PROXY &&
    !env.SESSIONNAME?.toLowerCase().startsWith('rdp-') &&
    !env.GITHUB_ACTIONS &&
    !env.TF_BUILD &&
    !env.SSH_CLIENT &&
    !env.SSH_CONNECTION &&
    !env.SSH_TTY &&
    !env.JOURNAL_STREAM &&
    !env.INVOCATION_ID &&
    !env.container &&
    !env.CONTAINER &&
    !env.ECS_CONTAINER_METADATA_URI &&
    !env.KUBERNETES_SERVICE_HOST &&
    !existsSync('/.dockerenv') &&
    !existsSync('/run/.containerenv'),
  )
}
