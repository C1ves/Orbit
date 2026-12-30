import { tr, locale } from '../../i18n'
import { unsafeAgentName, type AgentGrant, type AgentScope, type AgentPreset } from '@orbit/contracts'

export type Operation = { type: 'create' } | { type: 'rotate' | 'revoke'; grant: AgentGrant }
export type Proof = { password?: string; factor?: string }
export type IssueOptions = Proof & {
  days: number
  name?: string
  preset?: AgentPreset
  expectedManage?: boolean
  extras?: AgentScope[]
}
export type Receipt = { grant: AgentGrant; token: string }

export { agentPresetLabels as roles } from '../../labels'

export const local = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)
export const endpoint = location.origin + '/api/v1'
export { unsafeAgentName }
export function publicGrant(item: AgentGrant): AgentGrant {
  return unsafeAgentName(item.name) ? { ...item, name: 'Agent #' + item.id } : item
}
export function time(value: string | null) {
  if (!value) return tr('未使用')
  return new Date(value).toLocaleString(locale.value, {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
}
