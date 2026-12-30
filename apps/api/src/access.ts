import type { FastifyInstance } from 'fastify'
import type { Socket } from 'node:net'
import type pg from 'pg'
import type { Access, InboxScope } from './context.ts'

// Long-lived responses (SSE, collaboration, Pi, file streams) need the same
// revocation boundary as ordinary requests. The CLI runs in a separate process.
export function accessRegistry(app: FastifyInstance, db: pg.Pool) {
  const records = new Map<() => void, Access>()
  function trackAccess(scope: Access, cancel: () => void) {
    records.set(cancel, scope)
    return () => {
      records.delete(cancel)
    }
  }
  function interrupt(matches: (scope: Access) => boolean) {
    for (const [cancel, scope] of records) {
      if (!matches(scope)) continue
      records.delete(cancel)
      try {
        cancel()
      } catch {
        /* transport already closed */
      }
    }
  }
  const disconnect = (sid: string) => interrupt((s) => s.sid === sid)
  const disconnectUser = (uid: number) => interrupt((s) => s.uid === uid)
  const disconnectAgent = (id: number) => interrupt((s) => s.agent === id)
  const disconnectProject = (project: number, uid?: number) =>
    interrupt((s) => s.project === project && (uid ? s.uid === uid : s.writing === true))
  const listeners = new Set<(p: number) => void>()
  type InboxListener = (scope: InboxScope, id: number) => void
  const inboxListeners = new Set<InboxListener>()
  function onInboxChange(listener: InboxListener) {
    inboxListeners.add(listener)
  }
  function onProjectClose(listener: (p: number) => void) {
    listeners.add(listener)
  }
  // Unlike archive, trash revokes reads too, including SSE and ongoing downloads.
  function closeProject(project: number) {
    for (const listener of listeners) listener(project)
    interrupt((s) => s.project === project)
  }
  const demote = (p: number, uid: number) =>
    interrupt((s) => s.uid === uid && s.project === p && s.management === true)
  let client: pg.PoolClient | undefined,
    closed = false,
    timer: NodeJS.Timeout | undefined
  // Browsers may preconnect without sending an HTTP request. Node's idle
  // keep-alive cleanup does not cover these sockets on server.close().
  const sockets = new Set<Socket>()
  app.server.on('connection', (socket) => {
    if (closed) return socket.destroy()
    sockets.add(socket)
    socket.once('close', () => sockets.delete(socket))
  })
  // A response that finishes after server.close() can become idle after
  // Node's initial sweep. Let ongoing requests finish before reaping it.
  app.addHook('onResponse', async () => {
    if (closed) app.server.closeIdleConnections()
  })
  async function listen() {
    if (closed) return
    try {
      const connection = await db.connect()
      if (closed) {
        connection.release()
        return
      }
      client = connection
      const lost = () => {
        if (client !== connection) return
        client = undefined
        connection.release(true)
        reconnect()
      }
      connection.once('error', lost)
      connection.on('notification', (msg) => {
        if (!msg.payload) return
        if (msg.channel === 'orbit_inbox') {
          const [scope, value] = msg.payload.split(':')
          const id = Number(value)
          if (
            (scope === 'project' ||
              scope === 'user' ||
              scope === 'scope' ||
              scope === 'friends' ||
              scope === 'social') &&
            Number.isSafeInteger(id) &&
            id > 0
          )
            for (const listener of inboxListeners) listener(scope, id)
          return
        }
        const [key, p] = msg.payload.split(':').map(Number)
        if (msg.channel === 'orbit_revoke') disconnectUser(key)
        if (msg.channel === 'orbit_leave') disconnectProject(p, key)
        if (msg.channel === 'orbit_demote') demote(p, key)
        if (msg.channel === 'orbit_agent') disconnectAgent(key)
        if (msg.channel === 'orbit_trash') closeProject(key)
      })
      await connection.query(
        'LISTEN orbit_revoke; LISTEN orbit_leave; LISTEN orbit_agent; LISTEN orbit_demote; LISTEN orbit_trash; LISTEN orbit_inbox',
      )
    } catch {
      if (client) {
        client.release(true)
        client = undefined
      }
      reconnect()
    }
  }
  function reconnect() {
    if (closed || timer) return
    timer = setTimeout(() => {
      timer = undefined
      void listen()
    }, 2000)
    timer.unref()
  }
  app.addHook('onReady', listen)
  app.addHook('preClose', async () => {
    closed = true
    for (const socket of sockets) if (socket.bytesRead === 0) socket.destroy()
    clearTimeout(timer)
    interrupt(() => true)
    if (client) {
      const conn = client
      client = undefined
      conn.release(true)
    }
  })
  return {
    trackAccess,
    disconnect,
    disconnectUser,
    disconnectAgent,
    disconnectProject,
    closeProject,
    onProjectClose,
    onInboxChange,
    demote,
  }
}
