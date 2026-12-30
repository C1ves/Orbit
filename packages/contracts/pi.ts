export const skills = {
  'weekly-report': '项目周报',
  progress: '项目进展报告',
  minutes: '会议纪要与行动项',
  editing: '文档整理',
  retrospective: '验收复盘',
  'task-breakdown': '需求拆解',
  'selection-to-tasks': '选区转任务',
} as const
export const protocols = {
  'openai-completions': 'OpenAI Chat Completions',
  'anthropic-messages': 'Anthropic Messages',
} as const
export type Protocol = keyof typeof protocols
export type Skill = keyof typeof skills
export type Mode = 'off' | 'live'
export type Settings = {
  mode: Mode
  defaultModel: number | null
  selectable: boolean
  skills: Skill[]
}
export type Capabilities = { basic: boolean; stream: boolean; tools: boolean; vision?: boolean }
export type PiFeatures = { thinking: boolean; webSearch: boolean }
export function deepSeekService(url: string, protocol: Protocol, upstream?: string) {
  if (
    upstream &&
    !['deepseek-flash', 'deepseek-v4-pro', 'deepseek-v4-flash', 'deepseek-v4-flash-vision-exp'].includes(
      upstream,
    )
  )
    return false
  const base = url.trim().replace(/\/+$/, '')
  return protocol === 'anthropic-messages'
    ? base === 'https://api.deepseek.com/anthropic'
    : [
        'https://api.deepseek.com',
        'https://api.deepseek.com/v1',
        'https://api.deepseek.com/beta',
      ].includes(base)
}
export type Connection = {
  id: number
  name: string
  chat: string
  messages: string
  enabled: boolean
  configured: boolean
}
export type ModelEntry = {
  id: number
  name: string
  connection: number
  upstream: string
  protocol: Protocol
  enabled: boolean
  revision: number
  receiverRevision: number
  features?: PiFeatures
  tested: string | null
  failure: string | null
  capabilities: Capabilities | null
}
export type Catalog = {
  mode: Mode
  hasHistory?: boolean
  skills: Skill[]
  lastReceiver?: string
  lastScope?: Scope
  accessEpoch: number
  projectEpoch: number
  manage: boolean
  models: {
    id: number
    name: string
    provider: string
    destination: string
    upstream: string
    features?: PiFeatures
    protocol: Protocol
    revision: number
    tools: boolean
    vision?: boolean
  }[]
  defaultModel: number | null
  reason: string
}
export type AdminData = {
  settings: Settings
  connections: Connection[]
  models: ModelEntry[]
  availableModels: number[]
  keyReady: boolean
  forced: boolean
  policy: Mode
  archived: boolean
  trustedHosts: string[]
}
export type PlatformPi = {
  mode: Mode
  forced: boolean
  keyReady: boolean
  enabledProjects: number
  configuredProjects: number
  trustedHosts: string[]
  allowedHosts: string[] | null
}
export type Activity = {
  id: number
  model: number | null
  mode: Mode
  skill: string
  created: string
  result: string
  duration: number | null
  tokens: number | null
  searches: number
}
export type Audit = { id: number; actor: number | null; action: string; result: string; created: string }
export type Metrics = {
  count: number
  success: number
  finished: number
  tokens: number | null
  duration: number | null
  trend: {
    at: string
    from: string
    to: string
    count: number
    errors: number
    tokens: number | null
    searches: number
  }[]
  failures: Activity[]
  searches: number
  errors: number
}
export type PlatformUsage = Omit<Metrics, 'failures'>
export type PlatformCalls = {
  total: number
  rows: {
    project: number | null
    count: number
    success: number
    errors: number
    tokens: number | null
    duration: number | null
    searches: number
    tests: number
    last: string
  }[]
}
export type WebSource = { title: string; site: string; url: string; date?: string }
export type WebStatus =
  'unused' | 'disabled' | 'unavailable' | 'blocked' | 'empty' | 'failed' | 'timeout' | 'success'
export type Hit = {
  publicId?: string
  kind: 'task' | 'doc' | 'canvas' | 'file' | 'folder'
  file?: import('./files.ts').FilePlace
  fileNumber?: number
  id: number
  name: string
  snippet: string
  source?: string
  revision: number
  num?: number
  taskRead?: {
    via: 'read_task' | 'project_stats' | 'task_activity' | 'read_comments'
    assigneeName: string | null
    status: string
    usedAssigneeRef?: true
  }
}
export const scopesByAccess = ['message', 'project', 'discussion'] as const
export type Scope = (typeof scopesByAccess)[number]
export function scopeRank(scope: Scope) {
  // Legacy records with an unknown scope must require explicit consent.
  const rank = scopesByAccess.indexOf(scope)
  return rank < 0 ? Infinity : rank
}
export type Attachment = { task: number } | { resource: number; source: string; text: string }
export type InkRef = { resource: number; strokes: string[]; fingerprint: string }
// The PNG only lives in the preview and the current model request.
export type InkPreview = InkRef & { image: string }
export type InkResult = InkRef & { key: string }
export type Proposal = {
  title: string
  acceptance: string
  index?: number
  key: string
  selection?: import('./index.ts').Selection
}
// A message has one document slot ('document') and one slot per proposal UUID.
// The assistant's original body, document and proposals stay immutable.
export type ChatOutput = {
  key: string
  revision: number
  title?: string
  content?: string
  acceptance?: string
  resource?: number
  task?: number
}
export type ChatOutputWrite = Omit<ChatOutput, 'resource' | 'task'> & {
  accessEpoch?: number
  projectEpoch?: number
  publish?: boolean
  legacyKey?: string
}
// Drafts carry the visible snapshot. Published references are resolved by the server.
export type ChatReference = Pick<ChatOutput, 'key' | 'title' | 'content' | 'acceptance'> & {
  message: number
}
export type ChatData = {
  requestScope?: 'project' | 'discussion'
  scope: Scope
  modelName: string
  web?: { status: WebStatus; sources: WebSource[] }
  sources?: Hit[]
  items?: Proposal[]
  document?: { title: string; content: string; key: string }
  error?: string
  attachments?: Attachment[]
  files?: import('./files.ts').FileAccess[]
  // Exact editions used by this turn or quoted from its history. No file bytes.
  fileReads?: { file: number; version: number }[]
  currentCanvas?: number
  ink?: InkResult
  // Additional sources for a multi-board answer or a follow-up. No image bytes.
  inkSources?: InkRef[]
  reference?: { message: number; key: string; title: string }
}
export const inkRefs = (data: ChatData): InkRef[] =>
  data.ink ? [data.ink, ...(data.inkSources ?? [])] : (data.inkSources ?? [])
export type ChatMessage = {
  id: number
  role: 'user' | 'assistant'
  body: string
  created: string
  receiver: string
  data: ChatData
  basedOnDraft?: boolean
  outputs?: ChatOutput[]
}
export function needsReceiverAcceptance(
  previous: Pick<Catalog, 'lastReceiver' | 'lastScope'>,
  receiver: string,
  scope: Scope,
) {
  return (
    previous.lastReceiver !== receiver ||
    !previous.lastScope ||
    scopeRank(scope) > scopeRank(previous.lastScope)
  )
}

// Explicitly selected text from a different model is transferable. Private
// draft replies, file/ink grants and older endpoints of this model are not.
export function canForward(message: ChatMessage, receiver: string) {
  if (message.receiver === receiver) return true
  const { data } = message
  return (
    message.receiver.split(':')[0] !== receiver.split(':')[0] &&
    !message.basedOnDraft &&
    !data.reference &&
    !data.files?.length &&
    !data.fileReads?.length &&
    !inkRefs(data).length &&
    !data.sources?.some((h) => h.kind === 'file')
  )
}
export type ChatPage = { items: ChatMessage[]; next: number | null }
export type ChatChange = { thread: number; message?: number; origin?: string; deleted?: boolean }
export type Thread = { id: number; title: string; updated: string }
