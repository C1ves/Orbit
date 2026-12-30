import { scopeRank, states, type ChatData, type ChatReference, type Scope } from '@orbit/contracts'
import { check, many, one, type DB } from '../db.ts'
import { readSnapshot, type LiveDocs } from '../sources.ts'
import { draftFields, slot, sourceMessage, type Address } from './outputs.ts'
import type { CurrentReference } from './prompt.ts'
import type { TurnSources } from './taskFacts.ts'
import { taskAssignee } from './weekly.ts'

type Reference = CurrentReference & { verify: () => Promise<void> }
const changed = '当前引用已更新，请重新核对'

export async function resolveReference(
  db: DB,
  live: LiveDocs,
  address: Address,
  receiver: string,
  scope: Scope,
  ref: ChatReference,
  facts?: TurnSources,
  includeInk?: (data: ChatData) => Promise<boolean>,
  includeFiles?: (data: ChatData, receiver: string) => boolean,
): Promise<Reference> {
  const { message, p } = address
  const source = await sourceMessage(db, address)
  check(
    source.receiver === receiver && scopeRank(scope) >= scopeRank(source.data.scope),
    403,
    '当前引用与接收方或资料范围不符，请重新选择',
  )
  slot(source, ref.key)
  if (includeFiles)
    check(includeFiles(source.data, source.receiver), 403, '请重新选择这份引用使用的共享文件')
  const published = async () =>
    (
      await many(
        db,
        'SELECT resource,task FROM chat_outputs WHERE message=$1 AND key=$2 AND (resource IS NOT NULL OR task IS NOT NULL)',
        message,
        ref.key,
      )
    )[0]
  const saved = await published()
  if (!saved) {
    if (includeInk) check(await includeInk(source.data), 409, '引用的笔迹已变更，请移除这份引用后再试')
    // The sender has the version actually on screen, even if the autosave is
    // still in flight. An omitted or removed reference never reaches here.
    const value = draftFields(source, ref, true)
    return {
      kind: 'draft',
      value,
      async verify() {
        check(!(await published()), 409, changed)
      },
    }
  }

  // Published references are identifiers only. Never accept client text as a
  // representation of another collaborator's current document or task.
  check(
    ref.title === undefined && ref.content === undefined && ref.acceptance === undefined,
    409,
    changed,
  )
  if (saved.task) {
    const row = await one(
      db,
      `SELECT id,num,title,description,acceptance,due::text,state,version,${taskAssignee}
       FROM tasks t WHERE project=$1 AND id=$2 AND deleted IS NULL`,
      [p, saved.task],
    )
    const reading = facts?.record(row, 'read_task')
    return {
      kind: 'task',
      value: { ...row, status: states[row.state as keyof typeof states], ...reading },
      async verify() {
        const current = await one(
          db,
          'SELECT version FROM tasks WHERE project=$1 AND id=$2 AND deleted IS NULL',
          [p, saved.task],
        )
        check(current.version === row.version, 409, changed)
      },
    }
  }
  const room = p + ':' + saved.resource
  const row = await one(
    db,
    "SELECT name,snapshot,revision FROM resources WHERE project=$1 AND id=$2 AND kind='doc'",
    [p, saved.resource],
  )
  const content = readSnapshot(live(room), row.snapshot, (doc) => doc.getText('source').toString())
  facts?.add({ kind: 'doc', id: saved.resource, name: row.name, revision: row.revision, snippet: '' })
  return {
    kind: 'document',
    value: { title: row.name, content },
    async verify() {
      const current = await one(
        db,
        "SELECT name,revision FROM resources WHERE project=$1 AND id=$2 AND kind='doc'",
        [p, saved.resource],
      )
      const now = live(room)
      check(current.name === row.name, 409, changed)
      if (now) check(now.getText('source').toString() === content, 409, changed)
      else if (current.revision !== row.revision) {
        // The last collaborator may have left after the first read, flushing
        // the same live text as a newer snapshot. Compare the actual content.
        const stored = await one(db, 'SELECT snapshot FROM resources WHERE project=$1 AND id=$2', [
          p,
          saved.resource,
        ])
        check(
          readSnapshot(live(room), stored.snapshot, (doc) => doc.getText('source').toString()) ===
            content,
          409,
          changed,
        )
      }
    },
  }
}
