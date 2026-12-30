import { tr } from '../i18n'
import { ref, shallowRef, watch } from 'vue'
import { passwordLength } from '@orbit/contracts'
import { me } from './session'

export type SecurityState = {
  mfa: boolean
  available: boolean
  backupRemaining: number
  recovery: boolean
  recent: boolean
  passwordChanged: string | null
  resetAt: string | null
  resetExpires: string | null
  resetCompleted: string | null
}
export type CodeKind = 'enrollment' | 'backups' | 'recovery'
export const issued = shallowRef<{ kind: CodeKind; codes: string[] }>()

// Enrollment revokes all sessions. Its response can arrive on either side of the SSE logout.
export function showIssuedCodes(kind: CodeKind, codes: string[], account?: number) {
  const id = me.value?.user.id
  if (id !== account && !(kind === 'enrollment' && !id)) return
  if (kind === 'enrollment') me.value = undefined
  securityOpen.value = false
  issued.value = { kind, codes }
}

export function passwordProblem(password: string, isNew = true) {
  if (!password) return isNew ? tr('请输入新密码') : tr('请输入密码')
  const length = Array.from(password).length
  if (length < passwordLength.min) return tr('密码至少需要 ') + passwordLength.min + tr(' 个字符')
  return isNew && length > passwordLength.max
    ? tr('密码最多可用 ') + passwordLength.max + tr(' 个字符')
    : ''
}

type Verification = {
  title?: string
  subject?: string
  impact?: string
  action?: string
  force?: boolean
}

export const securityOpen = ref(false)
export function openSecurity() {
  if (me.value) securityOpen.value = true
}

export const verification = shallowRef<Verification>()
let pending: Promise<boolean> | undefined
let resolveRequest: ((verified: boolean) => void) | undefined

/** Only share a prompt when its stated purpose is identical. Never cache credentials here. */
export function reauthenticate(options: Verification = {}): Promise<boolean> {
  if (!me.value) return Promise.resolve(false)
  if (pending) {
    const current = verification.value!
    return current.title === options.title &&
      current.subject === options.subject &&
      current.impact === options.impact &&
      current.action === options.action &&
      !!current.force === !!options.force
      ? pending
      : Promise.resolve(false)
  }
  pending = new Promise<boolean>((resolve) => {
    resolveRequest = resolve
  })
  verification.value = options
  return pending
}

export function finishVerification(verified = false) {
  verification.value = undefined
  resolveRequest?.(verified)
  resolveRequest = undefined
  pending = undefined
}

watch(
  () => me.value?.user.id,
  () => {
    finishVerification()
    securityOpen.value = false
    issued.value = undefined
  },
  { flush: 'sync' },
)
