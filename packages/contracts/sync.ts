import type { Board, FileEntry, FileLibrary, Resource, Task } from './index.ts'

export type ProjectCopy = { cursor: string; board: Board; files: FileLibrary }
type Changes<T> = { put: T[]; remove: number[] }
export type ProjectDelta = {
  base: string
  cursor: string
  header?: Omit<Board, 'tasks' | 'resources'>
  tasks?: Changes<Task>
  resources?: Changes<Resource>
  files?: Changes<FileEntry>
  attachments?: Omit<FileLibrary, 'entries'>
}
export type ProjectPull = ProjectCopy | ProjectDelta

function update<T extends { id: number }>(rows: T[], delta?: Changes<T>) {
  if (!delta) return rows
  const byId = new Map(rows.map((row) => [row.id, row]))
  for (const id of delta.remove) byId.delete(id)
  for (const row of delta.put) byId.set(row.id, row)
  return Array.from(byId.values())
}

// Never advance a cursor separately from the data to which it refers.
export function applyPull(before: ProjectCopy | undefined, result: ProjectPull): ProjectCopy {
  if (!('base' in result)) return result
  if (!before || before.cursor !== result.base) throw Error('本地数据已变更，请重新同步')
  const tasks = update(before.board.tasks, result.tasks)
  if (result.tasks) tasks.sort((a, b) => b.num - a.num)
  const byId = (a: { id: number }, b: { id: number }) => a.id - b.id
  const resources = update(before.board.resources, result.resources)
  if (result.resources) resources.sort(byId)
  const entries = update(before.files.entries, result.files)
  if (result.files) entries.sort(byId)
  return {
    cursor: result.cursor,
    board: { ...before.board, ...result.header, tasks, resources },
    files: { ...before.files, ...result.attachments, entries },
  }
}
