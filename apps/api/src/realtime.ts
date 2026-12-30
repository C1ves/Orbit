import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { ServerResponse } from 'node:http'
import type pg from 'pg'
import { type Context, identity, param, member } from './context.ts'
import { accessRegistry } from './access.ts'
import { validSession } from './security/sessions.ts'
export function realtime(app: FastifyInstance, db: pg.Pool) {
  type Stream = {
    p: number
    sid: string
    uid: number
    res: ServerResponse
    inbox: boolean
    home: boolean
  }
  const streams = new Set<Stream>()
  const online = (p: number) =>
    Array.from(new Set([...streams].filter((s) => s.p === p).map((s) => s.uid)))
  function emit(p: number, changed = false, task?: number, origin?: unknown) {
    const data = JSON.stringify({ online: online(p), changed, task, origin })
    for (const s of streams)
      if (s.p === p && !s.res.destroyed && !s.res.writableEnded) s.res.write('data: ' + data + '\n\n')
  }
  const ctx: Context = {
    app,
    db,
    ...accessRegistry(app, db),
    notify: (p, task, origin) => {
      emit(p, true, task, origin)
      homeChanged(p)
    },
    notifyProfiles: (p) => {
      ctx.notify(p)
      if (closing || !streams.size) return
      profileProjects.add(p)
      schedule()
    },
    notifySnapshot: (p, resource) => {
      // Coalesce autosaves separately. Typing must not reload the identity,
      // project directory, or task list of everyone on their home page.
      if (!closing && Array.from(streams).some((s) => s.home)) {
        snapshots.add(p)
        snapshotTimer ??= setTimeout(() => {
          snapshotTimer = undefined
          const projects = [...snapshots]
          snapshots.clear()
          void signal('materials', projects).catch(reconnect)
        }, 3000)
      }
      for (const s of streams)
        if (s.p === p && !s.res.destroyed && !s.res.writableEnded)
          s.res.write('event: snapshot-saved\ndata: ' + resource + '\n\n')
    },
    notifyFiles: (p) => {
      homeChanged(p)
      for (const s of streams)
        if (s.p === p && !s.res.destroyed && !s.res.writableEnded)
          s.res.write('event: files-changed\ndata: {}\n\n')
    },
    notifyChat: (p, uid, change) => {
      const event = 'event: assistant-changed\ndata: ' + JSON.stringify(change) + '\n\n'
      for (const s of streams)
        if (s.p === p && s.uid === uid && !s.res.destroyed && !s.res.writableEnded) s.res.write(event)
    },
    invalidateCatalog: (project) => {
      // This signal has no admin data. Clients re-read their own permitted models.
      for (const { res, p } of streams)
        if ((!project || project === p) && !res.destroyed && !res.writableEnded)
          res.write('event: catalog-changed\ndata: {}\n\n')
    },
  }
  ctx.onProjectClose((p) => emit(p, true))
  // A project page can use its existing EventSource for inbox invalidations.
  // This keeps the browser at one long-lived HTTP connection per tab.
  // Recheck sessions and the *sending* project's membership on every batch.
  // Never put message contents, project identifiers or counts on the wire.
  const subscriptions = new Set<number>()
  const homeProjects = new Set<number>()
  const snapshots = new Set<number>()
  let snapshotTimer: NodeJS.Timeout | undefined
  const profileProjects = new Set<number>()
  const readers = new Set<number>()
  const scopes = new Set<number>()
  const friendUsers = new Set<number>()
  const directUsers = new Set<number>()
  let timerId: NodeJS.Timeout | undefined
  let homeTimer: NodeJS.Timeout | undefined
  // Reuse the personal inbox stream. A changed task or shared file carries
  // no identifiers and never generates a chat notification.
  function homeChanged(p: number) {
    if (closing || !p || !Array.from(streams).some((s) => s.home)) return
    homeProjects.add(p)
    if (homeTimer) return
    homeTimer = setTimeout(() => {
      homeTimer = undefined
      const projects = [...homeProjects]
      homeProjects.clear()
      void signal('home', projects).catch(reconnect)
    }, 180)
  }
  function schedule() {
    if (!timerId) timerId = setTimeout(() => void invalidate().catch(reconnect), 24)
  }
  async function invalidate() {
    timerId = undefined
    const projects = [...subscriptions]
    const users = [...readers]
    const changed = new Set(scopes)
    const profiles = [...profileProjects]
    const friends = [...friendUsers]
    const direct = [...directUsers]
    profileProjects.clear()
    subscriptions.clear()
    readers.clear()
    scopes.clear()
    friendUsers.clear()
    directUsers.clear()
    // Personal changes follow the same session validation, with no project audience.
    if (friends.length) await signal('friends', [], friends)
    if (direct.length) await signal('social', [], direct)
    // Members looking at a profile can be in a different project or on
    // their home page. Recheck membership before even sending a blank hint.
    if (profiles.length) await signal('profiles', profiles)
    if (projects.length || users.length) await signal('inbox', projects, users, changed)
  }
  function reconnect() {
    // A reconnect performs a fresh authenticated pull after a database interruption.
    for (const s of streams) if (s.inbox && !s.res.writableEnded) s.res.end()
  }
  async function signal(
    channel: 'inbox' | 'home' | 'materials' | 'profiles' | 'friends' | 'social',
    projects: number[],
    users: number[] = [],
    changed?: Set<number>,
  ) {
    const audience = channel === 'home' || channel === 'materials' ? 'home' : 'inbox'
    const interested = [...streams].filter(
      (s) => s[audience] && !s.res.destroyed && !s.res.writableEnded,
    )
    if (!interested.length) return
    const { rows } = await db.query(
      `SELECT s.token FROM sessions s JOIN users u ON u.id=s.uid
         WHERE s.token=ANY($1::text[]) AND ${validSession}
           AND (s.uid=ANY($2::int[]) OR EXISTS (
             SELECT FROM project_members pm JOIN projects p ON p.id=pm.project
              WHERE pm.uid=s.uid AND pm.left_at IS NULL AND p.deleted_at IS NULL
                AND p.id=ANY($3::int[])
           ))`,
      [[...new Set(interested.map((s) => s.sid))], users, projects],
    )
    const eligible = new Set(rows.map((r) => r.token))
    for (const s of interested) {
      if (!eligible.has(s.sid) || !streams.has(s) || s.res.destroyed || s.res.writableEnded) continue
      if (s.res.writableLength > 32768) s.res.end()
      else s.res.write('event: ' + (changed?.has(s.uid) ? 'inbox-scope' : channel) + '\ndata: {}\n\n')
    }
  }
  let closing = false
  ctx.onInboxChange((scope, id) => {
    if (closing || !streams.size) return
    if (scope === 'project') subscriptions.add(id)
    else if (scope === 'friends') friendUsers.add(id)
    else if (scope === 'social') directUsers.add(id)
    else readers.add(id)
    if (scope === 'scope') scopes.add(id)
    schedule()
  })
  const subscribe = () => {
    async function open(req: FastifyRequest, reply: FastifyReply, p: number) {
      const uid = req.user.id
      // Register before checking membership so a concurrent trash cannot miss
      // a stream whose authorization query is still in flight.
      const res = reply.raw
      let ended = false
      const stop = ctx.trackAccess({ uid, sid: req.sid, project: p || undefined }, () => {
        ended = true
        if (res.headersSent) res.end()
      })
      res.once('close', stop)
      if (p) await member(db, p, uid)
      else await identity(db, req.sid)
      // An in-flight authorization can finish after preClose drained the
      // streams and idle sockets. Let EventSource reconnect without creating
      // another stream or leaving a fresh keep-alive connection behind.
      if (closing || ended || res.destroyed)
        return reply.header('Connection', 'close').type('text/event-stream').send('')
      const s = {
        p,
        uid,
        sid: req.sid,
        res,
        inbox: !p || (req.query as { inbox?: string }).inbox === '1',
        home: !p && (req.query as { home?: string }).home === '1',
      }
      reply.hijack()
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-store',
        'X-Accel-Buffering': 'no',
      })
      streams.add(s)
      res.on('close', () => {
        streams.delete(s)
        if (p) emit(p)
      })
      if (p) emit(p)
      else res.write(': connected\n\n')
    }
    app.get('/api/projects/:p/events', (req, reply) => open(req, reply, param(req)))
    app.get('/api/messages/events', (req, reply) => open(req, reply, 0))
    const timer = setInterval(() => {
      for (const s of streams)
        Promise.all([identity(db, s.sid), s.p ? member(db, s.p, s.uid) : undefined])
          .then(() => !s.res.destroyed && !s.res.writableEnded && s.res.write(': ping\n\n'))
          .catch(() => s.res.end())
    }, 12000)
    app.addHook('preClose', async () => {
      closing = true
      clearTimeout(timerId)
      clearTimeout(homeTimer)
      clearTimeout(snapshotTimer)
      clearInterval(timer)
      for (const s of streams) s.res.end()
    })
  }
  return { ctx, subscribe }
}
