import { tr } from '../i18n'
import { computed, ref, shallowRef } from 'vue'
import { displayName, accountLabel, type Board } from '@orbit/contracts'
import { api, HttpError } from '../shared/api'
import { say, undoAction } from '../shared/feedback'
import { me, user } from '../auth/session'
import { active, panel, taskForm, choices, locate, unsaved } from './panels'
export const board = shallowRef<Board>()
// The owner's own trash request may close the event stream before its response arrives.
export const movingToTrash = ref<number>()
export const archived = computed(() => !!board.value?.project.archived)
export const owner = computed(() => board.value?.project.role === 'owner')
export const mine = computed(() => !!board.value?.project.manage && !archived.value)
export const project = computed(() => '/projects/' + board.value?.project.id)
export const online = ref<number[]>([]),
  live = ref(false)
const members = computed(() => new Map(board.value?.members.map((m) => [m.id, m])))
const ambiguous = computed(() => {
  const seen = new Set<string>(),
    twice = new Set<string>()
  for (const member of members.value.values()) {
    const key = displayName(member).normalize('NFKC').toLowerCase()
    if (seen.has(key)) twice.add(key)
    seen.add(key)
  }
  return twice
})
export const person = (id: number | null) => (id ? members.value.get(id) : undefined)
export function who(id: number | null) {
  const active = person(id)
  if (!active) return former(id) || tr('未分配')
  const name = displayName(active)
  return ambiguous.value.has(name.normalize('NFKC').toLowerCase()) ? name + ' · @' + active.name : name
}
export function identityOf(id: number | null) {
  const member = person(id)
  return member ? accountLabel(member) : who(id)
}
function former(id: number | null) {
  const row = board.value?.former.find((m) => m.id === id)
  return row ? row.name + tr('（已离开）') : ''
}
export const resource = (id: number) => board.value?.resources.find((r) => r.id === id)
export const task = (id?: number) => board.value?.tasks.find((t) => t.id === id)
export const links = (id: number) => board.value?.links.filter((l) => l.task === id) || []
export const linked = (r: number, s: string) =>
  task(board.value?.links.find((l) => l.resource === r && l.source === s)?.task)
export function reset() {
  tickets.clear()
  appliedTasks.clear()
  undoAction.value = undefined
  generation++
  board.value = undefined
  active.value = undefined
  panel.value = ''
  taskForm.value = undefined
  choices.value = []
  locate.value = undefined
  online.value = []
  live.value = false
  unsaved.value = false
}
// Only suppress a response after a newer snapshot has actually arrived.
let generation = 0,
  applied = 0,
  requested = 0
export async function refresh(p = board.value?.project.id) {
  if (!p) return
  const session = generation,
    ticket = ++requested
  const data = await api<Board>('/projects/' + p + '/board')
  if (session === generation && ticket > applied && me.value) {
    applied = ticket
    // A slow project snapshot must not roll back newer task events.
    const previous = board.value?.project
    const newSession =
      previous &&
      (previous.epoch !== data.project.epoch || previous.access_epoch !== data.project.access_epoch)
    if (newSession) {
      tickets.clear()
      appliedTasks.clear()
      generation++
    }
    const recent = new Set([...appliedTasks].filter(([, n]) => n > ticket).map(([id]) => id))
    if (recent.size && board.value) {
      data.tasks = [
        ...data.tasks.filter((t) => !recent.has(t.id)),
        ...board.value.tasks.filter((t) => recent.has(t.id)),
      ].sort((a, b) => b.num - a.num)
      data.links = [
        ...data.links.filter((l) => !recent.has(l.task)),
        ...board.value.links.filter((l) => recent.has(l.task)),
      ]
    }
    if (newSession || (previous?.manage && !data.project.manage)) {
      taskForm.value = undefined
      choices.value = []
      undoAction.value = undefined
    }
    const own = data.members.find((u) => u.id === me.value!.user.id)
    if (own && own.profileVersion > me.value.user.profileVersion) {
      const { id, name, nickname, hasAvatar, profileVersion } = own
      me.value = { ...me.value, user: { id, name, nickname, hasAvatar, profileVersion } }
    }
    const cached = me.value.projects.find((item) => item.id === p)
    if (
      cached &&
      (cached.version !== data.project.version ||
        cached.role !== data.project.role ||
        cached.access_epoch !== data.project.access_epoch)
    )
      me.value = {
        ...me.value,
        projects: me.value.projects.map((item) => (item.id === p ? { ...item, ...data.project } : item)),
      }
    const transfer = board.value?.transfer
    board.value = data
    if (previous && previous.owner !== data.project.owner && data.project.owner !== me.value.user.id)
      say(who(data.project.owner) + tr(' 已接任项目所有者'))
    else if (previous && data.transfer && data.transfer.id !== transfer?.id && data.transfer.exceptional)
      say(tr('平台已发起所有权交接，等待 {0} 确认', who(data.transfer.candidate)))
    else if (transfer?.exceptional && !data.transfer && previous?.owner === data.project.owner)
      say(tr('本次交接已结束，项目所有者未变更'))
    detailRevision.value++
  }
}
export const detailRevision = ref(0)
const tickets = new Map<number, number>(),
  appliedTasks = new Map<number, number>()
export async function updateTask(id: number) {
  const session = generation,
    ticket = ++requested
  tickets.set(id, ticket)
  const data = await api<Pick<Board, 'tasks' | 'links'>>(project.value + '/tasks/' + id + '/summary')
  const b = board.value
  if (!b || session !== generation || ticket < applied || tickets.get(id) !== ticket) return
  appliedTasks.set(id, ticket)
  board.value = {
    ...b,
    tasks: [...b.tasks.filter((t) => t.id !== id), ...data.tasks].sort((a, b) => b.num - a.num),
    links: [...b.links.filter((l) => l.task !== id), ...data.links],
  }
  if (active.value === id) detailRevision.value++
}
export async function write(path: string, body: unknown, method = 'POST') {
  const p = board.value!.project.id
  const result = await api(project.value + path, body, method).catch(async (e) => {
    if (e instanceof HttpError && e.status === 409) await refresh()
    throw e
  })
  if (p === board.value?.project.id) {
    const id = path === '/tasks' ? result.id : Number(path.match(/^\/tasks\/(\d+)/)?.[1])
    if (id) await updateTask(id)
    else await refresh()
  }
  return result
}
