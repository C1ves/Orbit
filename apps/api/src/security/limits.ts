import type { FastifyRequest } from 'fastify'
import { check, digest } from '../db.ts'

const windows = new Map<string, { expires: number; count: number }>()
const accountKey = (purpose: string, account: string | number) =>
  purpose + ':user:' + digest(String(account).toLowerCase())
export function verifiedLogin(name: string) {
  // A freshly verified password ends this account's failed-attempt streak.
  // Do not reset the source budget or any second-factor limits.
  windows.delete(accountKey('login', name))
}
let cleanup = 0
function count(key: string, max: number, now: number) {
  let entry = windows.get(key)
  if (!entry || entry.expires <= now) {
    entry = { expires: now + 60000, count: 0 }
    windows.set(key, entry)
  }
  check(++entry.count <= max, 429, '尝试过于频繁，请稍后重试')
}

// Orbit uses a single HTTP process. Keep source and account budgets separate
// so switching between sessions cannot reset the per-account cooldown.
export function throttle(
  req: FastifyRequest,
  purpose: string,
  account?: string | number,
  max = 10,
  perSource = 60,
) {
  const now = Date.now()
  if (now >= cleanup) {
    cleanup = now + 60000
    for (const [key, item] of windows) if (item.expires <= now) windows.delete(key)
  }
  count(purpose + ':ip:' + req.ip, perSource, now)
  if (account !== undefined) count(accountKey(purpose, account), max, now)
}
