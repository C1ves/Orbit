import type {
  RoomState,
  SpaceInbox,
  SpaceMentions,
  SpaceMessage,
  SpaceRef,
  SpaceRefKey,
} from '@orbit/contracts'
import { check, many, one, type DB } from '../db.ts'

// All counts share a single snapshot. A withdrawn message is a visible
// placeholder in history, but never an unread message or an @mention.
const counts = `
  left join space_receipts receipt on receipt.project=p.id and receipt.uid=$1
  cross join lateral (
    select count(*)::int as unread, coalesce(min(m.id),0) as "firstUnread",
      coalesce(max(m.id),0) as "latestUnread",
      (count(*) filter(where m.mentions @> array[$1::int]))::int as mentions,
      coalesce(max(m.id) filter(where m.mentions @> array[$1::int]),0) as "latestMention"
    from space_messages m
    where m.project=p.id and m.id>coalesce(receipt.through,0) and m.author<>$1 and m.withdrawn is null
  ) unread
  cross join lateral (
    select coalesce(max(revision),0)::text as revision, coalesce(max(id),0) as latest
    from space_messages where project=p.id
  ) versions`

const excerpt = `m.id, coalesce(u.nickname,u.name) as author, m.created, m.withdrawn is not null as withdrawn,
  case when m.withdrawn is not null then '消息已撤回'
       when m.body='' then '分享了项目资料' else left(m.body,160) end as body`

export async function inbox(db: DB, uid: number): Promise<SpaceInbox> {
  const items = await many(
    db,
    `
    select p.id as project,p.public_id as "publicId",p.name,pm.access_epoch,p.epoch,
      p.archived is not null as archived,coalesce(receipt.through,0) as "readThrough",
      unread.*,versions.*,row_to_json(preview) as last
    from projects p
    join project_members pm on pm.project=p.id and pm.uid=$1 and pm.left_at is null
    ${counts}
    left join lateral (
      select ${excerpt}
      from space_messages m join users u on u.id=m.author
      where m.project=p.id and m.id=versions.latest
    ) preview on true
    where p.deleted_at is null
    order by versions.latest desc,p.id desc`,
    uid,
  )
  return { items }
}

export async function mentions(db: DB, uid: number, before?: number): Promise<SpaceMentions> {
  const items = await many(
    db,
    `
    select m.project,${excerpt},m.id<=coalesce(receipt.through,0) as read
    from space_messages m
    join projects p on p.id=m.project and p.deleted_at is null
    join project_members pm on pm.project=p.id and pm.uid=$1 and pm.left_at is null
    join users u on u.id=m.author
    left join space_receipts receipt on receipt.project=p.id and receipt.uid=$1
    where m.mentions @> array[$1::int] and m.author<>$1 and m.withdrawn is null
      and ($2::int is null or m.id<$2)
    order by m.id desc limit 41`,
    uid,
    before,
  )
  return { items: items.slice(0, 40), more: items.length > 40 }
}

export async function roomState(db: DB, uid: number, project: number): Promise<RoomState> {
  return one(
    db,
    `
    select versions.*,unread.unread,unread.mentions,unread."firstUnread",coalesce(receipt.through,0) as "readThrough"
    from projects p
    join project_members pm on pm.project=p.id and pm.uid=$1 and pm.left_at is null
    ${counts}
    where p.id=$2 and p.deleted_at is null`,
    [uid, project],
  )
}

const refKey = (ref: SpaceRefKey) => ref.kind + '/' + ref.id
// Names never come from the message sender. They are looked up again using
// the same project boundary when a page is read, even for nested replies.
export async function referenceIndex(db: DB, p: number, refs: SpaceRefKey[]) {
  const result = new Map<string, SpaceRef>()
  if (!refs.length) return result
  const ids = (kind: SpaceRefKey['kind']) => [
    ...new Set(refs.filter((r) => r.kind === kind).map((r) => r.id)),
  ]
  const found: SpaceRef[] = await many(
    db,
    `
    SELECT 'task' AS kind,id,title AS name,num FROM tasks
      WHERE project=$1 AND id=ANY($2::int[]) AND deleted IS NULL
    UNION ALL SELECT 'doc',id,name,NULL FROM resources
      WHERE project=$1 AND id=ANY($3::int[]) AND kind='doc'
    UNION ALL SELECT 'file',id,name,NULL FROM project_files
      WHERE project=$1 AND id=ANY($4::int[]) AND kind<>'folder' AND trashed IS NULL`,
    p,
    ids('task'),
    ids('doc'),
    ids('file'),
  )
  for (const row of found)
    result.set(refKey(row), row.kind === 'task' ? row : { kind: row.kind, id: row.id, name: row.name })
  return result
}

const person = (alias: 'u' | 'v') => `json_build_object(
    'id',${alias}.id,'name',${alias}.name,'nickname',coalesce(${alias}.nickname,${alias}.name),
    'hasAvatar',${alias}.avatar is not null,'profileVersion',${alias}.profile_version)`

export async function messages(db: DB, project: number, ids: number[]): Promise<SpaceMessage[]> {
  if (!ids.length) return []
  const rows: SpaceMessage[] = await many(
    db,
    `
    select m.id,m.project,${person('u')} as author,m.body,m.created,m.edited,
      m.withdrawn is not null as withdrawn,m.version,m.refs,m.mentions,
      case when r.id is not null then json_build_object('id',r.id,'author',${person('v')},
        'withdrawn',r.withdrawn is not null,'body',case when r.withdrawn is not null then ''
        when r.body='' then '分享了项目资料' else left(r.body,200) end) end as reply,
      case when t.id is not null and m.withdrawn is null then
        json_build_object('id',t.id,'num',t.num,'title',t.title) end as task
    from space_messages m
    join users u on u.id=m.author
    left join space_messages r on r.project=m.project and r.id=m.reply
    left join users v on v.id=r.author
    left join tasks t on t.project=m.project and t.id=m.task and t.deleted is null
    where m.project=$1 and m.id=ANY($2::int[])
    order by m.id`,
    project,
    ids,
  )
  const byId = await referenceIndex(
    db,
    project,
    rows.flatMap((r) => r.refs),
  )
  for (const row of rows)
    row.refs = row.refs.map((ref) => byId.get(refKey(ref)) ?? { kind: ref.kind, id: ref.id, name: null })
  return rows
}

export async function message(db: DB, p: number, id: number) {
  const [item] = await messages(db, p, [id])
  check(item)
  return item
}
