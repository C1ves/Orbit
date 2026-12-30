import * as Y from 'yjs'
import { diffChars } from 'diff'
import { createHash } from 'node:crypto'
import { z } from 'zod'
import { type FastifyRequest } from 'fastify'
import { check, one, many, transaction, type DB } from './db.ts'
import {
  writeMember,
  setActor,
  member,
  param,
  name,
  source,
  key,
  once,
  type Context,
} from './context.ts'
import type { LiveDocs } from './sources.ts'

const bytes = (doc: Y.Doc) => Buffer.from(Y.encodeStateAsUpdate(doc))
function decode(data: Buffer | null) {
  const doc = new Y.Doc()
  if (data) Y.applyUpdate(doc, data)
  return doc
}
function content(data: Buffer | null) {
  const doc = decode(data)
  try {
    return doc.getText('source').toString()
  } finally {
    doc.destroy()
  }
}
const fingerprint = (data: Buffer) => createHash('sha256').update(data).digest('hex')
function offset(doc: Y.Doc, key: string) {
  const [, client, clock] = key.split('-').map(Number)
  const pos = Y.createAbsolutePositionFromRelativePosition(
    Y.createRelativePositionFromJSON({ tname: 'source', item: { client, clock } }),
    doc,
  )
  if (pos && pos.type === doc.getText('source') && anchor(doc, pos.index) === key) return pos.index
}
function anchor(doc: Y.Doc, index: number) {
  const item = Y.createRelativePositionFromTypeIndex(doc.getText('source'), index).item
  return item && 'd-' + item.client + '-' + item.clock
}
function changes(before: string, after: string) {
  return (
    diffChars(before, after, { timeout: 80 }) || [
      { removed: true, added: false, value: before },
      { added: true, removed: false, value: after },
    ]
  )
}
type Kind = 'named' | 'before' | 'restore' | 'edit'
async function record(
  c: DB,
  r: number,
  snapshot: Buffer,
  authors: number[],
  kind: Kind,
  title?: string,
  restored?: number,
) {
  const [last, previous] = await many(
    c,
    "SELECT *, captured>now()-interval '90 seconds' AS recent FROM document_versions WHERE resource=$1 ORDER BY id DESC LIMIT 2",
    r,
  )
  const merge = kind === 'edit' && last.kind === 'edit' && last.recent
  const value = content(snapshot)
  const lastValue = content(last.snapshot)
  if (kind === 'edit' && lastValue === value) return
  if ((kind === 'named' || kind === 'before') && !authors.length && value === lastValue)
    authors = last.authors
  const base = merge ? content(previous.snapshot) : lastValue
  let added = 0,
    removed = 0
  for (const part of changes(base, value)) {
    if (part.added) added += Array.from(part.value).length
    if (part.removed) removed += Array.from(part.value).length
  }
  if (merge)
    return one(
      c,
      'UPDATE document_versions SET captured=now(), authors=$2, snapshot=$3, added=$4, removed=$5 WHERE id=$1 RETURNING id',
      [last.id, [...new Set<number>([...last.authors, ...authors])], snapshot, added, removed],
    )
  return one(
    c,
    'INSERT INTO document_versions(resource,kind,snapshot,authors,added,removed,title,restored_from) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id',
    [r, kind, snapshot, authors, added, removed, title, restored],
  )
}

// Use a single short critical section per room for applying incoming updates,
// saving snapshots and committing a restore. Nothing is broadcast before COMMIT.
export function documentHistory({ db, app, notify, notifySnapshot }: Context, live: LiveDocs) {
  const queues = new WeakMap<Y.Doc, Promise<void>>()
  const entered = new WeakMap<object, () => void>()
  async function enter(doc: Y.Doc) {
    const prev = queues.get(doc)
    let release!: () => void
    const next = new Promise<void>((done) => {
      release = done
    })
    queues.set(doc, next)
    await prev
    return release
  }
  async function locked<T>(doc: Y.Doc, run: () => Promise<T>) {
    const release = await enter(doc)
    try {
      return await run()
    } finally {
      release()
    }
  }
  const authors = new WeakMap<Y.Doc, Set<number>>()
  const base = '/api/projects/:p/resources/:r'
  async function access(req: FastifyRequest) {
    const p = param(req),
      r = param(req, 'r'),
      uid = req.user.id
    await member(db, p, uid)
    const row = await one(
      db,
      "SELECT snapshot FROM resources WHERE project=$1 AND id=$2 AND kind='doc'",
      [p, r],
    )
    return { p, r, uid, doc: live(p + ':' + r), snapshot: row.snapshot as Buffer | null }
  }
  function modify<T>(req: FastifyRequest, run: (c: DB) => Promise<T>) {
    return transaction(db, async (c) => {
      await writeMember(c, param(req), req.user.id, false, req.sid)
      return run(c)
    })
  }
  app.get(base + '/versions', async (req) => {
    const { r } = await access(req)
    return many(
      db,
      'SELECT v.id,captured,kind,authors,title,added,removed,restored_from,g.name AS "agentName" FROM document_versions v LEFT JOIN agent_grants g ON g.id=v.agent WHERE resource=$1 ORDER BY v.id DESC',
      r,
    )
  })
  app.get(base + '/versions/:v', async (req) => {
    const { r, doc, snapshot } = await access(req)
    const target = await one(
      db,
      'SELECT snapshot,captured FROM document_versions WHERE resource=$1 AND id=$2',
      [r, param(req, 'v')],
    )
    const data = doc ? bytes(doc) : snapshot || Buffer.from([0, 0])
    return {
      value: content(target.snapshot),
      current: content(data),
      captured: target.captured,
      base: fingerprint(data),
      target: fingerprint(target.snapshot || Buffer.from([0, 0])),
    }
  })
  app.post(base + '/versions', async (req) => {
    const { p, r, uid, doc } = await access(req)
    const body = z.object({ key, title: name }).parse(req.body)
    check(doc, 409, '请重新连接文档')
    return locked(doc, () =>
      modify(req, (c) =>
        once(c, p, uid, 'name-document-' + r, body, async () => {
          const data = bytes(doc)
          const entry = await record(c, r, data, [...(authors.get(doc) || [])], 'named', body.title)
          return { id: entry!.id }
        }),
      ),
    )
  })
  app.post(base + '/versions/:v/restore', async (req) => {
    const { p, r, uid, doc } = await access(req)
    const v = param(req, 'v')
    const body = z
      .object({ key, base: z.string().length(64), target: z.string().length(64) })
      .parse(req.body)
    check(doc, 409, '请重新连接文档')
    const result = await locked(doc, async () => {
      let update: Uint8Array | undefined
      const result = await modify(req, (c) =>
        once(c, p, uid, 'restore-' + r + '-' + v, body, async () => {
          check(live(p + ':' + r) === doc, 409, '文档已重新连接，请重新比较')
          const current = bytes(doc)
          const row = await one(
            c,
            'SELECT snapshot FROM document_versions WHERE resource=$1 AND id=$2',
            [r, v],
          )
          check(
            fingerprint(current) === body.base &&
              fingerprint(row.snapshot || Buffer.from([0, 0])) === body.target,
            409,
            '文档已变化，请重新比较',
          )
          const branch = decode(current),
            target = decode(row.snapshot)
          try {
            const text = branch.getText('source'),
              value = target.getText('source').toString()
            const delta = changes(text.toString(), value)
            branch.transact(() => {
              let offset = 0
              for (const part of delta) {
                if (part.removed) text.delete(offset, part.value.length)
                else {
                  if (part.added) text.insert(offset, part.value)
                  offset += part.value.length
                }
              }
            })
            check(text.toString() === value, 409, '无法完整恢复，请重新比较')
            await record(c, r, current, [...(authors.get(doc) || [])], 'before')
            const snapshot = bytes(branch)
            await one(
              c,
              'UPDATE resources SET snapshot=$1,revision=revision+1 WHERE id=$2 RETURNING id',
              [snapshot, r],
            )
            const refs = await many(
              c,
              'SELECT ref_id,source FROM task_links WHERE resource=$1 FOR UPDATE',
              r,
            )
            for (const ref of refs) {
              const keys = await many(
                c,
                'SELECT source FROM document_anchor_log WHERE ref_id=$1',
                ref.ref_id,
              )
              const index = [ref, ...keys]
                .map((l) => offset(target, l.source))
                .find((i) => i !== undefined)
              if (index === undefined) continue
              const next = anchor(branch, index)
              if (!next || next === ref.source) continue
              await c.query('INSERT INTO document_anchor_log VALUES($1,$2) ON CONFLICT DO NOTHING', [
                ref.ref_id,
                ref.source,
              ])
              await c.query(
                'UPDATE task_links SET source=$1 WHERE ref_id=$2 AND NOT EXISTS (SELECT 1 FROM task_links WHERE resource=$3 AND source=$1)',
                [next, ref.ref_id, r],
              )
            }
            const entry = await record(c, r, snapshot, [uid], 'restore', undefined, v)
            update = Y.encodeStateAsUpdate(branch, Y.encodeStateVector(doc))
            return { id: entry!.id }
          } finally {
            branch.destroy()
            target.destroy()
          }
        }),
      )
      if (update) {
        authors.get(doc)?.clear()
        Y.applyUpdate(doc, update, { source: 'local', context: {} })
      }
      return result
    })
    notify(p)
    return result
  })
  app.get(base + '/notes', async (req) => {
    const { r } = await access(req)
    return many(
      db,
      "SELECT n.*, COALESCE((SELECT json_agg(reply ORDER BY id) FROM document_replies reply WHERE thread=n.id),'[]') AS replies FROM document_notes n WHERE n.resource=$1 ORDER BY n.id DESC",
      r,
    )
  })
  const message = z.string().trim().min(1).max(4000)
  app.post(base + '/notes', async (req) => {
    const { p, r, uid, doc } = await access(req)
    const body = z
      .discriminatedUnion('action', [
        z.object({
          action: z.literal('start'),
          key,
          start: source,
          end: source,
          quote: z.string().max(16000),
          body: message,
        }),
        z.object({
          action: z.literal('reply'),
          key,
          thread: z.number().int().positive(),
          body: message,
        }),
        z.object({
          action: z.literal('resolve'),
          key,
          thread: z.number().int().positive(),
          resolved: z.boolean(),
        }),
      ])
      .parse(req.body)
    const result = await modify(req, (c) =>
      once(c, p, uid, 'document-note-' + r, body, async () => {
        if (body.action === 'start') {
          check(doc, 409, '请重新连接文档')
          const start = offset(doc, body.start),
            end = offset(doc, body.end)
          check(
            start !== undefined &&
              end !== undefined &&
              doc
                .getText('source')
                .toString()
                .slice(start, end + 1) === body.quote,
            409,
            '选区已变化，请重新选择',
          )
          return one(
            c,
            'INSERT INTO document_notes(resource,author,start_key,end_key,quote,body) VALUES($1,$2,$3,$4,$5,$6) RETURNING id',
            [r, uid, body.start, body.end, body.quote, body.body],
          )
        }
        await one(c, 'SELECT id FROM document_notes WHERE resource=$1 AND id=$2', [r, body.thread])
        if (body.action === 'reply')
          return one(
            c,
            'INSERT INTO document_replies(thread,author,body) VALUES($1,$2,$3) RETURNING id',
            [body.thread, uid, body.body],
          )
        return one(c, 'UPDATE document_notes SET resolved=$1 WHERE id=$2 RETURNING id', [
          body.resolved,
          body.thread,
        ])
      }),
    )
    notify(p)
    return result
  })
  async function persist(doc: Y.Doc, r: number) {
    const data = bytes(doc),
      set = authors.get(doc)
    const updated = await transaction(db, async (c) => {
      // Edits already accepted by this room must survive a later disconnect.
      const [project] = await many(
        c,
        'SELECT p.id FROM projects p JOIN resources r ON r.project=p.id WHERE r.id=$1 AND p.deleted_at IS NULL AND p.archived IS NULL FOR SHARE OF p',
        r,
      )
      if (!project) return
      if (set?.size === 1) await setActor(c, [...set][0], 'web')
      const changed = await c.query(
        'UPDATE resources SET snapshot=$1,revision=revision+1 WHERE id=$2 AND snapshot IS DISTINCT FROM $1',
        [data, r],
      )
      if (changed.rowCount && set) await record(c, r, data, [...set], 'edit')
      if (changed.rowCount) return project.id as number
    })
    if (updated) notifySnapshot(updated, r)
    set?.clear()
  }
  return {
    enter,
    persist,
    async before(doc: Y.Doc, connection: object) {
      entered.set(connection, await enter(doc))
    },
    after(connection: object) {
      entered.get(connection)?.()
      entered.delete(connection)
    },
    track(doc: Y.Doc, kind: string) {
      if (kind !== 'doc') return
      const set = new Set<number>()
      authors.set(doc, set)
      doc.getText('source').observe((_e, tr) => {
        const uid = tr.origin?.connection?.context?.user?.id
        if (uid) set.add(uid)
      })
    },
    store(doc: Y.Doc, r: number) {
      return locked(doc, () => persist(doc, r))
    },
  }
}
