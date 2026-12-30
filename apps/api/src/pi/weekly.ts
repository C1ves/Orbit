import { one, check, type DB } from '../db.ts'
// Completed work retains its author. A historical membership is not proof
// that a person can take a new assignment in this project.
export const authorLabel = `CASE WHEN pm.left_at IS NULL AND NOT u.disabled AND u.nickname IS NOT NULL AND u.nickname<>u.name THEN u.nickname||'（@'||u.name||'）' ELSE u.name END || CASE WHEN pm.left_at IS NOT NULL THEN '（已离开）'
  WHEN u.disabled THEN '（已停用）' ELSE '' END`
export const taskAssignee = `(SELECT ${authorLabel} FROM project_members pm
  JOIN users u ON u.id=pm.uid WHERE pm.project=t.project AND pm.uid=t.assignee) AS "assigneeName"`
export function period(zone: string) {
  const to = new Intl.DateTimeFormat('sv-SE', { timeZone: zone }).format(new Date())
  return { from: new Date(Date.parse(to) - 6 * 86400000).toISOString().slice(0, 10), to }
}
export async function summary(db: DB, p: number, zone: string, from: string, to: string, offset = 0) {
  check(from <= to, 400, '日期范围无效')
  const sql = `
 WITH facts AS (
 SELECT t.id,t.num,t.title,t.state,t.version,t.due::text,${taskAssignee},
   coalesce(t.state<>'done' AND t.due<(now() AT TIME ZONE $2)::date,false) AS overdue,
   (SELECT (a.created AT TIME ZONE $2)::date::text FROM task_events a
     WHERE a.task=t.id AND a.action='approve' ORDER BY a.version DESC LIMIT 1) AS approved,
   count(e.task)::int events,
   count(*) FILTER(WHERE e.action='approve')::int completed,
   count(*) FILTER(WHERE e.action='return')::int returned,
   (array_agg(e.reason ORDER BY e.version DESC) FILTER(WHERE e.action='return'))[1] reason
 FROM tasks t LEFT JOIN task_events e ON t.id=e.task AND (e.created AT TIME ZONE $2)::date BETWEEN $3::date AND $4::date
 WHERE t.project=$1 AND t.deleted IS NULL GROUP BY t.id
 ), totals AS (
 SELECT count(*)::int total,
   count(*) FILTER(WHERE state<>'done')::int unfinished,
   count(*) FILTER(WHERE state='review')::int review,
   count(*) FILTER(WHERE overdue)::int overdue,
   count(*) FILTER(WHERE state='doing')::int doing,
   count(*) FILTER(WHERE completed>0)::int completed,
   count(*) FILTER(WHERE completed>0 AND approved>due)::int "completedLate",
   count(*) FILTER(WHERE returned>0)::int returned,
   count(*) FILTER(WHERE completed>0 AND returned>0)::int "approvedAfterReturn",
   coalesce(sum(returned),0)::int returns
 FROM facts
 )
 SELECT *, (SELECT coalesce(json_agg(detail),'[]') FROM (
     SELECT *,approved>due AS "lateDelivery" FROM facts ORDER BY num LIMIT 20 OFFSET $5
   ) detail) items FROM totals`
  const result = await one(db, sql, [p, zone, from, to, offset])
  return {
    from,
    to,
    zone,
    ...result,
    next: offset + result.items.length < result.total ? offset + result.items.length : null,
  }
}
