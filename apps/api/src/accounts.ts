import { profiles, personFields } from './profiles.ts'
import { siteResolver } from './deployment.ts'
import { check, many, one, digest } from './db.ts'
import { roomIdentity, supportsDeviceLogin, type Agenda, type RecentMaterials } from '@orbit/contracts'
import { z } from 'zod'
import { identity, member, param, requestedMembership, type Context } from './context.ts'
import { loginRoutes } from './security/login.ts'
import { personalSecurity } from './security/personal.ts'
import { setupCookie } from './security/sessions.ts'

const publicPaths = new Set([
  '/api/auth/register',
  '/api/auth/login',
  '/api/auth/recover',
  '/api/auth/step',
  '/api/auth/initialize',
  '/api/auth/factor',
])

export function accounts(ctx: Context, origins: string[]) {
  const { app, db } = ctx
  const resolveSite = siteResolver(origins)
  app.addHook('onRequest', async (req, reply) => {
    reply.header('X-Content-Type-Options', 'nosniff').header('Referrer-Policy', 'same-origin')
    const path = req.routeOptions.url || req.url.split('?')[0]
    if (path === '/healthz') return
    const site = resolveSite(req)
    check(site, 403, '访问地址不受信任，请核对站点地址和端口')
    req.origin = site
    if (!path.startsWith('/api/') && path !== '/collab') {
      reply.header('X-Frame-Options', 'DENY')
      return
    }
    reply.header('Cache-Control', 'no-store')
    if (req.headers.origin !== undefined) check(req.headers.origin === site, 403, '请求来源不受信任')
    if (path.startsWith('/api/v1/')) return
    if (path.startsWith('/api/device/')) {
      check(supportsDeviceLogin(new URL(site)), 403, '设备登录需要 HTTPS 或本机回环地址')
      check(!req.url.includes('?'), 400, '请勿在地址中传入授权信息')
      if (
        req.method === 'POST' &&
        ['/api/device/code', '/api/device/token', '/api/device/revoke'].includes(path)
      ) {
        check(
          !Object.keys(req.headers).some(
            (key) =>
              key === 'origin' || key === 'cookie' || key === 'x-orbit' || key.startsWith('x-orbit-'),
          ),
          403,
          '请仅使用 CLI 请求设备授权',
        )
        check(path === '/api/device/revoke' || req.headers.authorization === undefined, 401)
        return
      }
    }
    check(req.headers.authorization === undefined, 401, '请使用网页登录')
    if (req.method !== 'GET' || path === '/collab') {
      check(req.headers.origin, 403, '请求来源不受信任')
      if (path !== '/collab') check(req.headers['x-orbit'] === '1', 403, '请求缺少校验标识')
    }
    req.sid = digest(req.cookies.orbit || '')
    if (publicPaths.has(path)) return
    if (path === '/api/auth/logout' && req.cookies[setupCookie] && !req.cookies.orbit) return
    const { id, name, admin, expires } = await identity(db, req.sid)
    if (path === '/api/me') reply.header('X-Orbit-Session-Until', expires.toISOString())
    const expected = req.headers['x-orbit-user'] || (req.query as { user?: string }).user
    check(!expected || String(id) === expected, 401, '登录账号已切换')
    req.user = { id, name }
    req.admin = admin
    const expectedMembership = req.headers['x-orbit-membership']
    if (expectedMembership && req.method !== 'GET' && path.startsWith('/api/projects/:p')) {
      const scope = await member(db, param(req), id)
      check(expectedMembership === roomIdentity(id, scope), 409, '项目访问状态已更新，请刷新后重试')
    }
  })
  app.addHook('preHandler', (req, _reply, next) => {
    const key = req.headers['x-orbit-membership']
    if (
      typeof key === 'string' &&
      req.method !== 'GET' &&
      req.routeOptions.url?.startsWith('/api/projects/:p')
    )
      return requestedMembership.run({ uid: req.user.id, p: param(req), key }, next)
    next()
  })
  app.addHook('onSend', async (_req, reply, payload) => {
    if (reply.statusCode === 429 && !reply.hasHeader('Retry-After')) reply.header('Retry-After', 60)
    return payload
  })
  loginRoutes(ctx)
  personalSecurity(ctx)
  profiles(ctx)
  app.post('/api/account/heartbeat', async (req) => {
    const active = await db.query(
      'UPDATE sessions SET last_seen=now() WHERE token=$1 AND uid=$2 AND expires>now()',
      [req.sid, req.user.id],
    )
    check(active.rowCount, 401, '请重新登录')
    return { ok: true }
  })
  app.post('/api/account/activity', async (req) => {
    await db.query(
      "INSERT INTO user_days(uid,day) SELECT uid,(now() AT TIME ZONE 'Asia/Shanghai')::date FROM sessions WHERE token=$1 AND uid=$2 AND expires>now() ON CONFLICT DO NOTHING",
      [req.sid, req.user.id],
    )
    return { ok: true }
  })
  // Personal work stays out of the identity object, which can be persisted
  // independently of the project's offline copy on a desktop.
  const agendaQuery = z
    .object({
      state: z.enum(['todo', 'doing']).optional(),
      q: z
        .string()
        .trim()
        .max(120)
        .regex(/^[^\0]*$/)
        .optional(),
      offset: z
        .string()
        .regex(/^(0|[1-9]\d{0,7})$/)
        .transform(Number)
        .optional(),
    })
    .strict()
  app.get('/api/me/agenda', async (req): Promise<Agenda> => {
    const { offset = 0, state, q = '' } = agendaQuery.parse(req.query)
    const rows = await many(
      db,
      `
      SELECT t.id,t.num,t.title,t.state,t.due::text,t.project,
        p.public_id AS "publicId",p.epoch,pm.access_epoch,count(*) over()::int AS total
      FROM project_members pm JOIN projects p ON p.id=pm.project
      JOIN tasks t ON t.project=p.id AND t.assignee=pm.uid
      WHERE pm.uid=$1 AND pm.left_at IS NULL AND p.deleted_at IS NULL AND p.archived IS NULL
        AND t.deleted IS NULL AND t.state IN ('todo','doing')
        AND ($3::text IS NULL OR t.state::text=$3)
        AND ($4::text='' OR strpos(lower(t.title),lower($4))>0 OR strpos(lower(p.name),lower($4))>0
          OR '#' || t.num = $4)
      ORDER BY t.due NULLS LAST,t.state='doing' DESC,t.id DESC LIMIT 40 OFFSET $2`,
      req.user.id,
      offset,
      state ?? null,
      q,
    )
    return { total: rows[0]?.total ?? 0, items: rows.map(({ total, ...task }) => task) }
  })
  const materialsQuery = z.object({ view: z.enum(['brief', 'recent']).default('recent') }).strict()
  app.get('/api/me/materials', async (req): Promise<RecentMaterials> => {
    const { view } = materialsQuery.parse(req.query)
    const limit = view === 'brief' ? 4 : 60
    // Default blank resources have no creation event. Notes, tasks and private
    // conversations must not move a document into the recent edits section.
    const items = await many(
      db,
      `SELECT p.id AS project, p.public_id AS "publicId", p.epoch, pm.access_epoch, m.*
       FROM project_members pm JOIN projects p ON p.id=pm.project
       CROSS JOIN LATERAL (
         (SELECT r.id, r.kind, r.name AS title, e.created AS updated
          FROM resources r
          CROSS JOIN LATERAL (
            SELECT created FROM project_events
            WHERE project=r.project AND resource=r.id
              AND action IN ('doc.edit','doc.create','canvas.edit','canvas.create')
            ORDER BY created DESC LIMIT 1
          ) e
          WHERE r.project=p.id
          ORDER BY e.created DESC, r.kind, r.id DESC LIMIT $2)
         UNION ALL
         (SELECT f.id, 'file', f.name, f.updated
          FROM project_files f
          WHERE f.project=p.id AND f.trashed IS NULL AND f.kind<>'folder'
          ORDER BY f.updated DESC, f.id DESC LIMIT $2)
       ) m
       WHERE pm.uid=$1 AND pm.left_at IS NULL AND p.deleted_at IS NULL AND p.archived IS NULL
       ORDER BY m.updated DESC, m.kind, m.id DESC LIMIT $2`,
      req.user.id,
      limit + 1,
    )
    return { items: items.slice(0, limit), more: items.length > limit }
  })
  app.get('/api/me', async (req) => ({
    user: await one(db, `SELECT ${personFields} FROM users u WHERE u.id=$1`, [req.user.id]),
    admin: req.admin,
    projects: await many(
      db,
      `SELECT p.id,p.public_id AS "publicId",p.name,p.owner,p.creator,p.version,p.archived,p.timezone,p.epoch,pm.access_epoch,
         CASE WHEN p.owner=pm.uid THEN 'owner' ELSE pm.role END AS role,
         count(t.id)::int total, count(t.id) FILTER(WHERE state='done')::int done,
         CASE WHEN count(t.id)=0 THEN json_build_object(
           'docs',(SELECT count(*) FROM resources WHERE project=p.id AND kind='doc'),
           'files',(SELECT count(*) FROM project_files WHERE project=p.id AND trashed IS NULL AND kind<>'folder')
         ) END AS materials
       FROM projects p JOIN project_members pm ON pm.project=p.id
       LEFT JOIN tasks t ON t.project=p.id AND t.deleted IS NULL
       WHERE pm.uid=$1 AND pm.left_at IS NULL AND p.deleted_at IS NULL
       GROUP BY p.id,pm.uid,pm.role,pm.access_epoch ORDER BY p.id DESC`,
      req.user.id,
    ),
  }))
}
