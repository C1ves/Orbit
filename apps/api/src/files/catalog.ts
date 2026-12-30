import {
  type FileEntry,
  type FileReceipt,
  type FileImpact,
  type FileKind,
  extension,
  internalPath,
  linkKeys,
  within,
} from '@orbit/contracts'
import { type DB, one, many, check, Problem } from '../db.ts'
import { type LiveDocs, readSnapshot } from '../sources.ts'
import * as Y from 'yjs'
import { filename, projectQuota, uploadBytes, type Stored } from './storage.ts'

export async function listing(db: DB, p: number, ids?: number[]): Promise<FileEntry[]> {
  if (ids && !ids.length) return []
  return many(
    db,
    `SELECT f.id,f.public_id AS "publicId",parent,name,kind,owner,f.created,updated,trashed,trash_root AS "trashRoot",
   current_version AS version,v.number,v.bytes::float8 AS bytes,v.mime,v.author,
   EXISTS(SELECT FROM file_versions cv WHERE cv.file=f.id AND cv.conflict) AS conflict
   FROM project_files f LEFT JOIN file_versions v ON v.id=f.current_version
   WHERE f.project=$1 AND ($2::int[] IS NULL OR f.id=ANY($2)) ORDER BY f.id`,
    p,
    ids,
  )
}
export async function links(db: DB, p: number) {
  return many(
    db,
    `SELECT l.task,l.file,l.author,l.source_version AS "sourceVersion",l.source_page AS "sourcePage",
 (SELECT number FROM file_versions WHERE id=l.source_version) AS "sourceNumber",l.submitted_version AS "submittedVersion",(SELECT number FROM file_versions WHERE id=l.submitted_version) AS "submittedNumber",accepted_version AS "acceptedVersion",v.number AS "acceptedNumber"
 FROM task_files l JOIN tasks t ON t.id=l.task LEFT JOIN file_versions v ON l.accepted_version=v.id
 WHERE l.project=$1 AND t.deleted IS NULL ORDER BY l.file,l.task`,
    p,
  )
}
// Only this internal read returns an opaque storage ID. Never serialize its result as metadata.
export type RawFile = Stored & {
  publicId: string
  id: number
  name: string
  kind: FileKind
  number: number
  version: number
  current: number
}
export async function fileBytes(db: DB, p: number, id: number, version?: number): Promise<RawFile> {
  return one(
    db,
    `SELECT f.id,f.public_id AS "publicId",f.name,f.kind,v.storage,v.mime,v.bytes::float8 AS bytes,v.digest,v.number,v.id AS version,
 f.current_version AS current FROM project_files f JOIN file_versions v ON v.file=f.id
 AND v.id=coalesce($3::integer,f.current_version)
 WHERE f.project=$1 AND f.id=$2 AND f.trashed IS NULL`,
    [p, id, version],
  )
}
export const revisions = (db: DB, p: number, id: number) =>
  many(
    db,
    `SELECT v.id,v.number,v.author,v.agent,(SELECT name FROM agent_grants g WHERE g.id=v.agent) AS "agentName",v.created,v.bytes::float8 AS bytes,v.mime,v.restored_from AS "restoredFrom",v.conflict
 FROM project_files f JOIN file_versions v ON v.file=f.id WHERE f.id=$1 AND f.project=$2 AND f.trashed IS NULL
 ORDER BY v.number DESC`,
    id,
    p,
  )

export async function activeEntry(db: DB, p: number, id: number) {
  return one(
    db,
    'SELECT id,public_id AS "publicId",owner,parent,name,kind,current_version AS version FROM project_files WHERE id=$1 AND project=$2 AND trashed IS NULL',
    [id, p],
  )
}
export async function checkParent(db: DB, p: number, id: number | null) {
  if (id !== null) check((await activeEntry(db, p, id)).kind === 'folder', 409, '请选择有效文件夹')
}
export async function availableName(
  db: DB,
  p: number,
  parent: number | null,
  input: string,
  keep: boolean,
  skip?: number,
) {
  const name = filename(input)
  const rows = await many(
    db,
    `SELECT lower(name) AS name FROM project_files WHERE project=$1 AND parent IS NOT DISTINCT FROM $2::int
 AND trashed IS NULL AND id IS DISTINCT FROM $3::int`,
    p,
    parent,
    skip,
  )
  const names = new Set(rows.map((r) => r.name))
  if (!names.has(name.toLowerCase())) return name
  check(keep, 409, '此位置已有同名文件或文件夹')
  const compound = name.match(/\.tar\.(?:gz|bz2|xz|zst)$/i)
  const pos = compound?.index ?? name.lastIndexOf('.'),
    suffix = pos > 0 && name.length - pos < 16 ? name.slice(pos) : ''
  const base = name.slice(0, name.length - suffix.length)
  for (let i = 2; ; i++) {
    const tail = ' (' + i + ')' + suffix
    const candidate = base.slice(0, 180 - tail.length).replace(/[\uD800-\uDBFF]$/, '') + tail
    if (!names.has(candidate.toLowerCase())) return candidate
  }
}
type VersionTarget = { id: number; version: number | null }
export async function addVersion(
  c: DB,
  file: VersionTarget,
  uid: number,
  body: Stored,
  base: number | null,
  restore?: number,
): Promise<FileReceipt> {
  const conflict = base !== file.version
  const v = await one(
    c,
    `INSERT INTO file_versions(file,number,author,storage,mime,bytes,digest,conflict,restored_from)
 VALUES($1,(SELECT coalesce(max(number),0)+1 FROM file_versions WHERE file=$1),$2,$3,$4,$5,$6,$7,$8)
 RETURNING id AS version,number`,
    [file.id, uid, body.storage, body.mime, body.bytes, body.digest, conflict, restore],
  )
  if (!conflict) {
    await c.query('UPDATE project_files SET current_version=$2,updated=now() WHERE id=$1', [
      file.id,
      v.version,
    ])
    if (restore)
      await c.query('UPDATE file_versions SET conflict=false WHERE file=$1 AND id=$2', [
        file.id,
        restore,
      ])
  } else await c.query('UPDATE project_files SET updated=now() WHERE id=$1', [file.id])
  return { id: file.id, version: v.version, number: v.number, conflict }
}

export async function checkSpace(c: DB, p: number, bytes: number) {
  const r = await one(
    c,
    'SELECT storage_total(id) AS used,storage_limit,upload_limit_mib FROM projects WHERE id=$1',
    [p],
  )
  // The project is locked here. Its manager may have changed the limit while
  // we were streaming the file to disk.
  check(bytes <= uploadBytes(r), 413, '上传文件过大')
  check(
    Number(r.used) + bytes <= projectQuota(r.storage_limit),
    413,
    '项目空间不足，请清理回收站或联系平台管理员扩容',
  )
}
export type Action = 'move' | 'trash' | 'restore' | 'purge'
export function affected(
  entries: FileEntry[],
  ids: number[],
  action: Action,
  uid: number,
  manage: boolean,
) {
  const trash = action === 'restore' || action === 'purge'
  const roots = ids.map((id) => {
    const row = entries.find((x) => x.id === id)
    check(row && Boolean(row.trashed) === trash, 404, '资料已移动或不可用')
    check(!trash || row.trashRoot === id, 409, '请恢复或删除整个回收项目')
    return row
  })
  const scopes = entries.filter((e) => (trash ? ids.includes(e.trashRoot!) : !e.trashed))
  const touched = within(scopes, ids)
  const rows = scopes.filter((e) => touched.has(e.id))
  check(manage || rows.every((e) => e.owner === uid), 403, '包含其他成员的资料，请联系项目管理员')
  return {
    roots: trash ? roots : roots.filter((r) => r.parent === null || !touched.has(r.parent)),
    ids: rows.map((e) => e.id),
  }
}
export async function organize(
  c: DB,
  p: number,
  uid: number,
  manage: boolean,
  op: { action: Action; ids: number[]; parent?: number | null },
) {
  const entries = await listing(c, p)
  const { roots, ids } = affected(entries, op.ids, op.action, uid, manage)
  const parent = op.parent ?? null
  if (op.action === 'move') {
    check(parent === null || !ids.includes(parent), 409, '不能移入自身或子文件夹')
    await checkParent(c, p, parent)
    for (const r of roots) {
      await availableName(c, p, parent, r.name, false, r.id)
      await c.query('UPDATE project_files SET parent=$1,updated=now() WHERE id=$2', [parent, r.id])
    }
  } else if (op.action === 'trash') {
    for (const root of roots) {
      const group = [
        ...within(
          entries.filter((e) => !e.trashed),
          [root.id],
        ),
      ]
      await c.query('UPDATE project_files SET trashed=now(),trash_root=$1 WHERE id=ANY($2)', [
        root.id,
        group,
      ])
    }
  } else if (op.action === 'restore') {
    // Restore a folder's contents before resolving names of separately trashed children.
    // Their original parents can be anywhere in the same batch, in either selection order.
    const available = new Set(ids)
    for (const entry of entries) if (!entry.trashed) available.add(entry.id)
    if (ids.length > roots.length)
      await c.query(
        'UPDATE project_files SET trashed=NULL,trash_root=NULL WHERE project=$1 AND id=ANY($2) AND id<>trash_root',
        [p, ids],
      )
    for (const r of roots) {
      const destination = r.parent !== null && available.has(r.parent) ? r.parent : null
      const name = await availableName(c, p, destination, r.name, true)
      await c.query('UPDATE project_files SET parent=$1,name=$2,updated=now() WHERE id=$3', [
        destination,
        name,
        r.id,
      ])
      await c.query('UPDATE project_files SET trashed=NULL,trash_root=NULL WHERE project=$1 AND id=$2', [
        p,
        r.id,
      ])
    }
  } else {
    await c.query(
      'INSERT INTO file_cleanup(storage) SELECT DISTINCT storage FROM file_versions WHERE file=ANY($1) ON CONFLICT DO NOTHING',
      [ids],
    )
    await c.query('DELETE FROM project_files WHERE project=$1 AND id=ANY($2)', [p, ids])
  }
  return { ids }
}
export async function rename(c: DB, p: number, uid: number, manage: boolean, id: number, input: string) {
  const entry = await activeEntry(c, p, id)
  check(uid === entry.owner || manage, 403, '仅上传者或项目管理员可以改名')
  if (entry.kind !== 'folder') check(extension(entry.name) === extension(input), 400, '请保留原扩展名')
  const name = await availableName(c, p, entry.parent, input, false, id)
  await c.query('UPDATE project_files SET name=$2,updated=now() WHERE id=$1', [id, name])
  return { id, name }
}
// In-document references use the original #/ format. Users can also paste
// a preview URL or a file opened over its parent folder. Deletion covers
// every version, including links pasted before the file was renamed.
function referencesFile(
  text: string,
  project: number,
  files: Set<number>,
  projectKey: string,
  keys: Set<string>,
) {
  const links = /(?:#\/\d+\/files|\/p\/[^/?#\s<>"'()[\]]+\/files?)\b[^\s#<>"'()[\]，。；！？、（）]*/gu
  const root = '/' + project + '/files'
  for (const [href] of text.matchAll(links)) {
    const target = linkKeys(href)
    if (target.project && target.project !== projectKey) continue
    if (target.project && target.file) {
      if (keys.has(target.file)) return true
      continue
    }
    const [path, query] = internalPath(href).split('?', 2)
    if (!query) continue
    if (!target.project && path !== root && !path.startsWith(root + '/')) continue
    const id = new URLSearchParams(query).get('file')
    if (id && files.has(Number(id))) return true
  }
  return false
}

export async function impact(
  c: DB,
  live: LiveDocs,
  p: number,
  uid: number,
  ids: number[],
): Promise<FileImpact> {
  const tasks = await many(
    c,
    `SELECT t.id,t.num,t.title FROM tasks t WHERE t.project=$1 AND t.deleted IS NULL AND (
      EXISTS(SELECT FROM task_files l WHERE l.task=t.id AND l.file=ANY($2::int[]))
      OR EXISTS(SELECT FROM task_events e CROSS JOIN LATERAL jsonb_array_elements(e.artifacts) item
        WHERE e.task=t.id AND (item->>'file')::int=ANY($2::int[])))`,
    p,
    ids,
  )
  const resources = []
  const files = new Set(ids)
  const { projectKey, fileKeys } = await one(
    c,
    `SELECT p.public_id AS "projectKey",
    ARRAY(SELECT f.public_id FROM project_files f WHERE f.project=p.id AND f.id=ANY($2::int[])) AS "fileKeys"
    FROM projects p WHERE p.id=$1`,
    [p, ids],
  )
  const keys = new Set<string>(fileKeys)
  for (const { id, name, kind, snapshot } of await many(
    c,
    'SELECT id,name,kind,snapshot FROM resources WHERE project=$1',
    p,
  )) {
    const hit = readSnapshot(live(p + ':' + id), snapshot, (doc) => {
      if (kind === 'doc')
        return referencesFile(doc.getText('source').toString(), p, files, projectKey, keys)
      for (const shape of doc.getMap('shapes').values())
        if (
          shape instanceof Y.Map &&
          shape.get('kind') === 'image' &&
          files.has(shape.get('file') as number)
        )
          return true
      return false
    })
    if (hit) resources.push({ id, name, kind })
  }
  const privateRefs = Boolean(
    (
      await many(
        c,
        `SELECT 1 FROM chat_messages m JOIN conversations d ON m.thread=d.id
 CROSS JOIN LATERAL jsonb_array_elements(m.data->'sources') s
 WHERE d.uid=$1 AND d.project=$2 AND s->>'kind'='file' AND s->>'id'=ANY($3::text[]) LIMIT 1`,
        uid,
        p,
        ids.map(String),
      )
    ).length,
  )
  return { count: ids.length, tasks, resources, privateRefs }
}
