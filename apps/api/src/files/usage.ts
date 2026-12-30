import { one, type DB } from '../db.ts'
import { uploadLimits } from './storage.ts'

// Restoring a historical version can reuse its physical storage identifier.
// Attribute each object once. Trashed projects retain their entire physical
// footprint until purged, even though none of their files are currently live.
export const storageTotals = `
  logical_files AS (
    SELECT f.project,count(*)::int AS files FROM project_files f JOIN projects p ON p.id=f.project
    WHERE f.kind<>'folder' AND f.trashed IS NULL AND p.deleted_at IS NULL GROUP BY f.project
  ), objects AS (
    SELECT f.project,v.storage,max(v.bytes) AS bytes,
      bool_or(p.deleted_at IS NULL AND f.trashed IS NULL AND f.current_version=v.id) AS live,
      bool_and(p.deleted_at IS NOT NULL OR f.trashed IS NOT NULL) AS trash
    FROM project_files f JOIN projects p ON p.id=f.project JOIN file_versions v ON v.file=f.id
    GROUP BY f.project,v.storage
  ), storage AS (
    SELECT project,sum(bytes)::float8 AS bytes,coalesce(sum(bytes) FILTER(WHERE live),0)::float8 AS current,
      coalesce(sum(bytes) FILTER(WHERE NOT live AND NOT trash),0)::float8 AS history,
      coalesce(sum(bytes) FILTER(WHERE trash),0)::float8 AS trash FROM objects GROUP BY project
  )`

export async function usage(db: DB, p: number) {
  const { storage_limit, upload_limit_mib, ...totals } = await one(
    db,
    `WITH ${storageTotals}
    SELECT p.storage_limit, p.upload_limit_mib, coalesce(l.files,0) AS files, coalesce(s.bytes,0) AS bytes,
      coalesce(s.current,0) AS current, coalesce(s.history,0) AS history, coalesce(s.trash,0) AS trash
    FROM projects p LEFT JOIN logical_files l ON l.project=p.id
    LEFT JOIN storage s ON s.project=p.id WHERE p.id=$1 AND p.deleted_at IS NULL`,
    [p],
  )
  return { ...totals, ...uploadLimits({ storage_limit, upload_limit_mib }) }
}
