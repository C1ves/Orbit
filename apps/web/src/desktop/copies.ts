import { tr } from '../i18n'
import type { Project, ProjectCopy } from '@orbit/contracts'
import { journal } from '../files/journal'
import { all, keys, read, removeCleanCopy } from './db'
import type { Pin } from './files'
import { invalidateRoom, replays, roomKey } from './rooms'
import { activeScope, sessionGeneration } from './session'
import {
  activeRooms,
  cacheFailures,
  cachedProjects,
  drafts,
  lastSync,
  localWrites,
  preparingProjects,
  removingProjects,
} from './status'
import { isPulling } from './sync'

async function uploadCount(uid: number, project: Project) {
  const jobs = journal('orbit-files:' + uid + ':' + project.id)
  try {
    return (await jobs.keys()).filter((key) => key.split(':')[2] === project.publicId).length
  } finally {
    await jobs.close()
  }
}

export async function copyInfo(uid: number, project: Project, key: string) {
  if (!activeScope(key)) return
  const [data, rooms, pending, pins, uploads] = await Promise.all([
    read<ProjectCopy & { synced: number }>('copies', key),
    keys('rooms', key),
    keys('outbox', key),
    all<Pin>('pins', key),
    uploadCount(uid, project),
  ])
  if (!activeScope(key)) return
  const ready = new Set([...rooms, ...pending])
  const resources = data?.board.resources ?? []
  const files = data?.files.entries.filter((row) => !row.trashed && row.kind !== 'folder') ?? []
  const pinned = new Map(pins.map((pin) => [pin.file, pin]))
  const loaded = files.filter((row) => {
    const item = pinned.get(row.id)
    return item?.complete && item.version === row.version && item.key === key + 'f/' + row.publicId + '/'
  })
  return {
    synced: Math.max(data?.synced || 0, lastSync.value[project.id] || 0),
    present: !!data,
    ready: resources.filter((row) => ready.has(roomKey(key, row))).length,
    rooms: resources.length,
    files: files.length,
    pinned: loaded.length,
    bytes: loaded.reduce((sum, file) => sum + (file.bytes ?? 0), 0),
    uploads,
    pending: pending.length,
  }
}

export async function removeCopy(uid: number, project: Project, key: string) {
  const generation = sessionGeneration()
  const busy = () =>
    isPulling(key) ||
    preparingProjects.has(key) ||
    localWrites.value > 0 ||
    [...activeRooms, ...replays.keys()].some((room) => room.startsWith(key))
  const allowed = () =>
    activeScope(key) &&
    sessionGeneration() === generation &&
    !busy() &&
    !drafts.value.some((draft) => draft.key.startsWith(key))
  if (removingProjects.has(key) || !allowed()) throw Error(tr('请先等待项目同步完成'))
  removingProjects.add(key)
  try {
    const [copy, pending] = await Promise.all([
      read<ProjectCopy>('copies', key),
      uploadCount(uid, project),
    ])
    if (pending || !allowed() || !(await removeCleanCopy(key, allowed)))
      throw Error(tr('请先处理本项目的待同步修改和上传'))
    for (const row of copy?.board.resources ?? []) invalidateRoom(roomKey(key, row))
    cachedProjects.delete(key)
    cacheFailures.delete(key)
    delete lastSync.value[project.id]
  } finally {
    removingProjects.delete(key)
  }
}
