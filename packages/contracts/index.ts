export * from './urls.ts'
export * from './releases.ts'
export * from './messages.ts'
export * from './direct.ts'
import type { SpaceRefKey } from './messages.ts'
export const states = { todo: '待处理', doing: '进行中', review: '待验收', done: '已完成' } as const
export type State = keyof typeof states
export const actions = {
  start: '开始任务',
  submit: '提交验收',
  return: '退回修改',
  approve: '验收通过',
} as const
export type Action = keyof typeof actions
export const transitions: Record<Action, [State, State]> = {
  start: ['todo', 'doing'],
  submit: ['doing', 'review'],
  return: ['review', 'doing'],
  approve: ['review', 'done'],
}
export const events = {
  ...actions,
  create: '创建任务',
  edit: '更新任务',
  delete: '删除任务',
  assign: '改派任务',
  handoff: '交接任务',
  delivery: '关联交付物',
  archive: '归档任务',
  unarchive: '取消归档',
}
import type { Person } from './profile.ts'
export * from './profile.ts'
export type Role = 'owner' | 'admin' | 'member'
export const roles: Record<Role, string> = { owner: '所有者', admin: '管理员', member: '成员' }
export type Member = Person & {
  role: Role
  left_at: string | null
  disabled: boolean
  version: number
  joined: string | null
}
export type Project = {
  publicId: string
  role: Role
  creator: number
  version: number
  epoch: number
  access_epoch: number
  archived: string | null
  id: number
  name: string
  owner: number
  timezone: string
  total?: number
  done?: number
  materials?: { docs: number; files: number } | null
}
export type TrashedProject = Pick<Project, 'id' | 'publicId' | 'name' | 'version' | 'archived'> & {
  deletedAt: string
  members: number
}
export type Resource = {
  id: number
  publicId: string
  kind: 'doc' | 'canvas'
  name: string
  revision?: number
}
export type Link = { resource: number; source: string; task: number }
export type Task = {
  id: number
  publicId: string
  num: number
  title: string
  description: string
  acceptance: string
  assignee: number | null
  due: string | null
  state: State
  archived: boolean
  version: number
  comments: number
  origin?: {
    uid: number
    label: string
    thread?: number
    message?: number
    discussion?: number
    references?: SpaceRefKey[]
  }
}
export type Board = {
  project: Project & { manage: boolean }
  members: Member[]
  former: Pick<Member, 'id' | 'name' | 'left_at'>[]
  resources: Resource[]
  tasks: Task[]
  links: Link[]
  transfer?: {
    id: number
    candidate: number
    owner: number
    exceptional: boolean
    expires: string
  } | null
}
export type Detail = {
  comments: {
    id: number
    author: number
    body: string
    created: string
    edited: string | null
    agentName?: string
  }[]
  events: {
    actor: number
    agentName?: string
    artifacts?: { file?: number; document?: number; number?: number; versionId: number; page?: number }[]
    previous_assignee?: number
    next_assignee?: number
    action: keyof typeof events
    created: string
    reason: string
    version: number
    previous: State | null
    current: State
  }[]
}
export type Source = Pick<Link, 'resource' | 'source'>
export type Selection = Source & { text: string }
export type Candidate = { selection?: Selection; title: string; acceptance: string; similar: number[] }
export type Draft = { report?: string; candidates?: Candidate[]; references: number[] }
export * from './ops.ts'
export * from './agents.ts'
export * from './pi.ts'
export * from './strokes.ts'
export * from './files.ts'
export * from './sync.ts'
export type Identity = { user: Person; admin: boolean; projects: Project[] }
export type AgendaItem = Pick<Task, 'id' | 'num' | 'title' | 'due' | 'state'> & {
  project: number
  publicId: string
  epoch: number
  access_epoch: number
}
export type Agenda = { items: AgendaItem[]; total: number }

export type RecentMaterial = Pick<Project, 'publicId' | 'epoch' | 'access_epoch'> & {
  project: number
  id: number
  kind: 'doc' | 'canvas' | 'file'
  title: string
  updated: string
}
export type RecentMaterials = { items: RecentMaterial[]; more: boolean }
export function permitted(t: Task, user: number, project: Board['project']) {
  if (project.archived) return []
  return (Object.keys(actions) as Action[]).filter(
    (a) =>
      transitions[a][0] === t.state && (t.state === 'review' ? project.manage : user === t.assignee),
  )
}
export function roomIdentity(uid: number, project: Pick<Project, 'epoch' | 'access_epoch'>) {
  return project.epoch || project.access_epoch
    ? [uid, project.epoch, project.access_epoch].join('.')
    : String(uid)
}
export const colors = ['#5362DB', '#AD4E92', '#158578', '#C66C25', '#7C56CC', '#1B77A7']
export const color = (id: number) => colors[(id - 1) % colors.length]
