import { validSession } from '../security/sessions.ts'

// Project rows are joined only after reducing each relation to one row per
// project. A file with ten revisions cannot multiply tasks or member counts.
export const collaborationEvent = "action ~ '^(task|comment|file|doc|canvas)\\.'"
export const workTotals =
  "task_totals AS (SELECT project,count(*)::int AS tasks,count(*) FILTER(WHERE state='done')::int AS done " +
  'FROM tasks WHERE deleted IS NULL AND project IN (SELECT id FROM projects WHERE deleted_at IS NULL) GROUP BY project), ' +
  "resource_totals AS (SELECT project,count(*) FILTER(WHERE kind='doc')::int AS docs,count(*) FILTER(WHERE kind='canvas')::int AS canvases " +
  'FROM resources WHERE project IN (SELECT id FROM projects WHERE deleted_at IS NULL) GROUP BY project)'

export { storageTotals } from '../files/usage.ts'

export const activeGrant = 'revoked IS NULL AND expires>now()'
export const agentStats =
  'count(*)::int AS requests,count(*) FILTER(WHERE status>=400)::int AS failed,round(avg(duration))::int AS duration'
export const online =
  "EXISTS (SELECT 1 FROM sessions s WHERE s.uid=u.id AND s.expires>now() AND s.last_seen>now()-interval '90 seconds' " +
  `AND ${validSession})`
export const usedToday = "(now() AT TIME ZONE 'Asia/Shanghai')::date"
