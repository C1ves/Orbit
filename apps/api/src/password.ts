import { hash, verify } from '@node-rs/argon2'
import { passwordLength, passwordLengthLabel } from '@orbit/contracts'
import { check } from './db.ts'

export function hashPassword(password: string) {
  return hash(password, { memoryCost: 19456, timeCost: 2, parallelism: 1, algorithm: 2 })
}

export async function matchesPassword(encoded: string, value: string) {
  try {
    return await verify(encoded, value)
  } catch {
    return false
  }
}

// Do not count an unusable imported hash as a fallback administrator.
// Let Argon2 validate the whole encoded value, including its parameters.
export async function usablePasswordHash(encoded: string) {
  if (!encoded.startsWith('$argon2id$')) return false
  try {
    return !(await verify(encoded, ''))
  } catch {
    return false
  }
}

// Apply enrollment policy only when setting a password, never during login.
export function newPassword(value: string, name?: string) {
  const length = Array.from(value).length
  check(
    length >= passwordLength.min && length <= passwordLength.max,
    400,
    '新密码应为 ' + passwordLengthLabel,
  )
  const normalized = value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]/gu, '')
  const weak =
    /^(.)\1+$/u.test(value.trim()) ||
    /^(?:password|passw0rd|admin(?:istrator)?|qwerty(?:uiop)?|letmein|welcome|12345678|87654321|abcdefgh?|qwertyui|iloveyou|orbit|密码|管理员)[0-9]*$/.test(
      normalized,
    ) ||
    /^(..{0,7})\1+$/.test(normalized) ||
    /^(?:12345678901234567890|09876543210987654321|abcdefghijklmnopqrstuvwxyz|qwertyuiopasdfghjklzxcvbnm)/.test(
      normalized,
    ) ||
    (!!name && normalized === name.toLowerCase().replace(/[_.-]/g, ''))
  check(value.trim() && !weak, 400, '这个密码太常见，请换一个')
  return value
}
