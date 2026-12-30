import { z } from 'zod'
import {
  scopeRank,
  within,
  type ChatData,
  type FileAccess,
  type FileEntry,
  type FilePlace,
  type Scope,
} from '@orbit/contracts'
import { id } from '../context.ts'
import { check, many, type DB } from '../db.ts'
import { listing } from '../files/catalog.ts'

export const fileGrants = z
  .array(
    z.union([
      z.strictObject({ folder: z.number().int().min(0).max(2147483647) }),
      z.strictObject({ file: id, version: id.optional(), page: id.optional(), line: id.optional() }),
    ]),
  )
  .max(64)
  .default([])

type Edition = { file: number; version: number }
type Pin = Edition & { number: number; bytes: number }
type Entry = Pick<FileEntry, 'id' | 'name' | 'kind' | 'version' | 'number' | 'bytes'>
const unavailable = '共享文件或授权范围已变更，请重新选择'
const key = (place: Edition) => place.file + ':' + place.version

// The message controls disclosure separately from project membership. A folder
// expands through live descendants only. A pinned file never grants its siblings
// or another edition. Page and line are initial reading positions.
async function inspect(db: DB, p: number, grants: FileAccess[]) {
  const roots = grants.flatMap((g) => ('folder' in g ? [g.folder] : []))
  const direct = grants.filter((g): g is FilePlace => 'file' in g)
  const byId = new Map<number, Entry>()
  const full = new Set<number>()
  const all = roots.includes(0)
  if (roots.length) {
    const active = (await listing(db, p)).filter((entry) => !entry.trashed)
    const descendants = within(active, roots)
    const extra = new Set(direct.map((g) => g.file))
    for (const entry of active) {
      if (all || descendants.has(entry.id)) full.add(entry.id)
      if (full.has(entry.id) || extra.has(entry.id)) byId.set(entry.id, entry)
    }
    for (const folder of roots) check(folder === 0 || byId.get(folder)?.kind === 'folder')
  } else if (direct.length) {
    // The common case is one attached file. Do not enumerate the library
    // every time a tool or an outbound request verifies that one selection.
    const entries: Entry[] = await many(
      db,
      `SELECT f.id,f.name,f.kind,f.current_version AS version,v.number,v.bytes::float8 AS bytes
       FROM project_files f JOIN file_versions v ON v.id=f.current_version AND v.file=f.id
       WHERE f.project=$1 AND f.trashed IS NULL AND f.id=ANY($2::int[]) ORDER BY f.id`,
      p,
      direct.map((g) => g.file),
    )
    for (const entry of entries) byId.set(entry.id, entry)
  }
  for (const grant of direct) {
    const entry = byId.get(grant.file)
    check(entry && entry.kind !== 'folder' && entry.version)
    check(!grant.page || entry.kind === 'pdf', 400, '仅 PDF 支持按页读取')
    check(!grant.line || entry.kind === 'markdown' || entry.kind === 'text', 400, '仅文本支持按行读取')
    if (!grant.version) full.add(grant.file)
  }
  const pinned = direct.filter((g): g is FilePlace & Edition => !!g.version)
  const pins: Pin[] = pinned.length
    ? await many(
        db,
        `SELECT v.file,v.id AS version,v.number,v.bytes::float8 AS bytes
         FROM file_versions v JOIN project_files f ON f.id=v.file
         WHERE f.project=$1 AND f.trashed IS NULL AND v.id=ANY($2::int[]) ORDER BY v.number DESC`,
        p,
        pinned.map((g) => g.version),
      )
    : []
  const available = new Map(pins.map((r) => [key(r), r]))
  for (const place of pinned) check(available.has(key(place)))

  function covers(g: FileAccess) {
    if ('folder' in g)
      return g.folder === 0 ? all : full.has(g.folder) && byId.get(g.folder)?.kind === 'folder'
    return full.has(g.file) || (!!g.version && available.has(key({ file: g.file, version: g.version })))
  }
  function describe(entry: Entry) {
    if (!entry.version || !entry.number || entry.bytes === null || entry.kind === 'folder') return []
    const editions = full.has(entry.id)
      ? [{ file: entry.id, version: entry.version, number: entry.number, bytes: entry.bytes }]
      : pins.filter((pin) => pin.file === entry.id)
    return editions.map((edition) => ({
      ...edition,
      kind: entry.kind,
      name: entry.name,
      label: 'v' + edition.number,
      pinned: full.has(entry.id) ? undefined : true,
    }))
  }
  const labels = grants.map((g) => {
    if ('folder' in g)
      return { folder: g.folder, name: g.folder ? byId.get(g.folder)!.name : '项目全部共享文件' }
    const entry = byId.get(g.file)!
    const number = g.version
      ? available.get(key({ file: g.file, version: g.version }))!.number
      : undefined
    return { ...g, name: entry.name, kind: entry.kind, label: number ? '仅 v' + number : '全部版本' }
  })
  return { full, byId, covers, describe, labels, direct }
}

export type FileContext = Awaited<ReturnType<typeof fileContext>>

export async function fileContext(
  db: DB,
  p: number,
  grants: FileAccess[],
  receiver: string,
  scope: Scope,
  vision: boolean,
) {
  let view = await inspect(db, p, grants)
  const used = new Map<string, Edition>()
  let expired = false
  function remember({ file, version }: Edition) {
    used.set(key({ file, version }), { file, version })
  }
  function include(data: ChatData, previousReceiver: string) {
    const required = data.files ?? []
    const reads = data.fileReads ?? []
    if (!required.length && !reads.length) return !data.sources?.some((h) => h.kind === 'file')
    if (!grants.length || receiver !== previousReceiver || scopeRank(scope) < scopeRank(data.scope))
      return false
    if (!required.every(view.covers) || !reads.every(view.covers)) return false
    for (const place of reads) remember(place)
    return true
  }
  async function verify() {
    if (!grants.length) return
    try {
      view = await inspect(db, p, grants)
      check(Array.from(used.values()).every(view.covers), 409, unavailable)
    } catch (error) {
      expired = true
      throw error
    }
  }
  return {
    vision,
    remember,
    include,
    verify,
    get enabled() {
      return !!grants.length
    },
    get view() {
      return view
    },
    get error() {
      return expired ? unavailable : undefined
    },
    get dependencies() {
      return Array.from(used.values())
    },
  }
}
