import type { AgentPreset } from './agents.ts'

export type OpsRange = 'today' | '7d' | '30d'
export const GiB = 1024 ** 3
export const maxProjectGiB = Math.floor(Number.MAX_SAFE_INTEGER / GiB)
export type OpsWindow = { range: OpsRange; timezone: string; at: string; from: string; to: string }
export type OpsPage<T> = OpsWindow & { rows: T[]; total: number; page: number; size: number }
export type OpsStorage = {
  files: number
  bytes: number
  current: number
  history: number
  trash: number
  pendingObjects?: number
  pendingBytes?: number | null
}
export type OpsUsage = { requests: number; failed: number; duration: number | null }
export type OpsError = {
  requestId: string
  agent: number | null
  uid: number | null
  project: number | null
  operation: string
  status: number
  duration: number
  code: string | null
  created: string
}
export type OpsOverview = OpsWindow & {
  users: { registered: number; reserved: number; today: number; online: number; active: number }
  projects: { total: number; archived: number; active: number }
  collaboration: {
    tasks: number
    done: number
    docs: number
    canvases: number
    web: number
    agent: number
    pi: number
    legacy: number
  }
  storage: OpsStorage
  trend: {
    day: string
    users: number
    projects: number
    bytes: number | null
    web: number
    pi: number
    agent: number
    legacy: number
  }[]
  agents: OpsUsage & { active: number; errors: OpsError[] }
}
export type OpsAudit = {
  id: number
  actor: number | null
  action: string
  result: string
  created: string
  source: string | null
  entity: string | null
  target: number | null
  requestId: string | null
  reason: string | null
  details: Record<string, number | boolean | null>
}
export type OpsUser = {
  id: number
  name: string
  admin: boolean
  disabled: boolean
  reserved: boolean
  online: boolean
  state: 'active' | 'pending' | 'temporary'
  registered: string | null
  lastLogin: string | null
  created: number
  owned: number
  joined: number
  grants: number
}
export type OpsUserDetail = OpsUser & {
  recovery: boolean
  mfa: boolean
  resetAt: string | null
  resetExpires: string | null
  resetCompleted: string | null
  projects: {
    id: number
    publicId: string
    name: string
    created: boolean
    owned: boolean
    joined: boolean
    archived: string | null
  }[]
  agents: OpsAgent[]
  events: OpsAudit[]
}
export type OpsProject = {
  id: number
  publicId: string
  name: string
  creator: number
  creatorName: string
  owner: number
  ownerName: string
  ownerDisabled: boolean
  version: number
  created: string | null
  archived: string | null
  members: number
  lastActivity: string | null
  active: boolean
  tasks: number
  done: number
  docs: number
  canvases: number
  files: number
  bytes: number
}
export type OpsProjectDetail = OpsProject & {
  quota: number
  ownerUnavailable: boolean
  storage: OpsStorage
  candidates: { id: number; name: string }[]
  pending: {
    id: number
    owner: number
    candidate: number
    candidateName: string
    exceptional: boolean
    expires: string
  } | null
}
export type OpsAgent = OpsUsage & {
  id: number
  name: string
  uid: number
  userName: string
  project: number
  projectName: string
  preset: AgentPreset
  scopes: string[]
  status: 'active' | 'expired' | 'revoked'
  created: string
  expires: string
  lastUsed: string | null
  revoked: string | null
}
export type OpsAgentDetail = OpsAgent & { errors: OpsError[] }
export const opsReasons = ['账号安全', '岗位变更', '本人申请', '运维演练', '其他'] as const
