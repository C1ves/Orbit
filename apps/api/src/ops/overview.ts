import type { OpsOverview } from '@orbit/contracts'
import { lstat } from 'node:fs/promises'
import { storedPath } from '../files/storage.ts'
import { many, one } from '../db.ts'
import { agentErrors } from './agents.ts'
import {
  activeGrant,
  agentStats,
  collaborationEvent,
  online,
  storageTotals,
  usedToday,
  workTotals,
} from './aggregates.ts'
import type { Scope } from './query.ts'

// Purged objects are no longer part of retained versions. Inspect only
// recorded cleanup candidates, without listing the storage directory or
// exposing identifiers. A failed or unbounded scan must not suggest 0 bytes.
async function pendingStorage({ db }: Scope) {
  const queue = await many(
    db,
    'SELECT storage,count(*) OVER()::int AS total FROM file_cleanup LIMIT 100',
  )
  if (!queue.length) return {}
  const pendingObjects: number = queue[0].total
  if (pendingObjects > queue.length) return { pendingObjects, pendingBytes: null }
  const sizes = await Promise.all(
    queue.map(async ({ storage }) => {
      try {
        const info = await lstat(storedPath(storage))
        return info.isFile() ? info.size : null
      } catch (error) {
        return (error as NodeJS.ErrnoException).code === 'ENOENT' ? 0 : null
      }
    }),
  )
  const pendingBytes = sizes.includes(null)
    ? null
    : sizes.reduce<number>((sum, size) => sum + (size ?? 0), 0)
  return { pendingObjects, pendingBytes }
}

async function trend({ db, window }: Scope) {
  return many(
    db,
    `
    WITH days AS (
      SELECT day::date FROM generate_series(
        ($1::timestamptz AT TIME ZONE 'Asia/Shanghai')::date::timestamp,
        (($2::timestamptz-interval '1 microsecond') AT TIME ZONE 'Asia/Shanghai')::date::timestamp,
        interval '1 day') AS d(day)
    ), activity AS (
      SELECT (created AT TIME ZONE 'Asia/Shanghai')::date AS day,project,source,
        CASE WHEN action IN ('doc.edit','canvas.edit') AND resource IS NOT NULL
          THEN concat('save/',resource,'/',coalesce(actor,0),'/',floor(extract(epoch FROM created)/60)) ELSE id::text END AS event
      FROM project_events WHERE created >= $1 AND created < $2 AND ${collaborationEvent}
        AND project IN (SELECT id FROM projects WHERE deleted_at IS NULL)
    ), counts AS (
      SELECT day,count(DISTINCT project)::int AS projects,
        count(DISTINCT event) FILTER(WHERE source='web')::int AS web,
        count(DISTINCT event) FILTER(WHERE source='agent')::int AS agent,
        count(DISTINCT event) FILTER(WHERE source='pi')::int AS pi,
        count(DISTINCT event) FILTER(WHERE source='legacy')::int AS legacy
      FROM activity GROUP BY day
    ), usage AS (
      SELECT day,count(*)::int AS users FROM user_days WHERE day IN (SELECT day FROM days) GROUP BY day
    ), snapshots AS (
      SELECT day,bytes,lead(day) OVER (PARTITION BY project ORDER BY day) AS next FROM storage_days
    ), storage AS (
      SELECT d.day,sum(s.bytes)::float8 AS bytes FROM days d JOIN snapshots s ON
         s.day<=d.day AND (s.next>d.day OR s.next IS NULL) GROUP BY d.day
    ), tracking AS (
      SELECT (applied AT TIME ZONE 'Asia/Shanghai')::date AS started FROM migrations WHERE name='011_project_activity.sql'
    )
    SELECT d.day::text AS day, coalesce(u.users,0) AS users,coalesce(c.projects,0) AS projects,
      coalesce(c.web,0) AS web,coalesce(c.agent,0) AS agent,coalesce(c.pi,0) AS pi,coalesce(c.legacy,0) AS legacy,
      CASE WHEN d.day>=(SELECT started FROM tracking) THEN coalesce(s.bytes,0) ELSE s.bytes END AS bytes
    FROM days d LEFT JOIN counts c USING(day) LEFT JOIN usage u USING(day) LEFT JOIN storage s USING(day)
    ORDER BY d.day`,
    window.from,
    window.to,
  )
}

export async function overview(scope: Scope): Promise<OpsOverview> {
  const { db, window } = scope
  const users = await one(
    db,
    `
    SELECT count(*) FILTER (WHERE NOT reserved)::int AS registered,
      count(*) FILTER (WHERE reserved)::int AS reserved,
      count(*) FILTER (WHERE ${online})::int AS online,
      (SELECT count(*)::int FROM user_days WHERE day=${usedToday}) AS today,
      (SELECT count(DISTINCT uid)::int FROM user_days WHERE day>=($1::timestamptz AT TIME ZONE 'Asia/Shanghai')::date AND day<=(($2::timestamptz-interval '1 microsecond') AT TIME ZONE 'Asia/Shanghai')::date) AS active
    FROM users u`,
    [window.from, window.to],
  )
  const projects = await one(
    db,
    `
    SELECT count(*)::int AS total,count(archived)::int AS archived,
      (SELECT count(DISTINCT project)::int FROM project_events WHERE created>=$1 AND created<$2 AND ${collaborationEvent}
        AND project IN (SELECT id FROM projects WHERE deleted_at IS NULL)) AS active
    FROM projects WHERE deleted_at IS NULL`,
    [window.from, window.to],
  )
  const work = await one(
    db,
    `
    WITH ${workTotals}
    SELECT (SELECT coalesce(sum(tasks),0)::int FROM task_totals) AS tasks,
      (SELECT coalesce(sum(done),0)::int FROM task_totals) AS done,
      (SELECT coalesce(sum(docs),0)::int FROM resource_totals) AS docs,
      (SELECT coalesce(sum(canvases),0)::int FROM resource_totals) AS canvases`,
  )
  const storage = await one(
    db,
    `
    WITH ${storageTotals}
    SELECT (SELECT coalesce(sum(files),0)::int FROM logical_files) AS files,coalesce(sum(bytes),0)::float8 AS bytes,
      coalesce(sum(current),0)::float8 AS current,coalesce(sum(history),0)::float8 AS history,
      coalesce(sum(trash),0)::float8 AS trash FROM storage`,
  )
  const usage = await one(
    db,
    `
    SELECT ${agentStats},(SELECT count(*)::int FROM agent_grants WHERE ${activeGrant}) AS active
    FROM agent_requests WHERE created>=$1 AND created<$2`,
    [window.from, window.to],
  )
  const rows = await trend(scope)
  const sum = (field: string) => rows.reduce((total, item) => total + item[field], 0)
  const errors = await agentErrors(scope)
  return {
    ...window,
    users,
    projects,
    storage: { ...storage, ...(await pendingStorage(scope)) },
    collaboration: {
      ...work,
      web: sum('web'),
      agent: sum('agent'),
      pi: sum('pi'),
      legacy: sum('legacy'),
    },
    trend: rows,
    agents: { ...usage, errors },
  }
}
