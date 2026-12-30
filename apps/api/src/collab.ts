import websocket from '@fastify/websocket'
import { Hocuspocus } from '@hocuspocus/server'
import { documentHistory } from './documentHistory.ts'
import { type Doc } from 'yjs'
import { roomIdentity, color, type User } from '@orbit/contracts'
import { check, one } from './db.ts'
import { type Context, identity, member } from './context.ts'
type Access = {
  sid: string
  user: User
  rooms: Map<number, { key: string; stop: () => void }>
  close: () => void
}
export async function collab(ctx: Context) {
  const { db, app } = ctx
  // Only bound the peer's close handshake. Queued edits and database writes
  // still drain in onClose, even if a suspended tab never acknowledges Close.
  const options = { maxPayload: 2 * 1024 * 1024, closeTimeout: 1500 }
  await app.register(websocket, { options })
  // Track mutations, including pure deletes, through each asynchronous snapshot write.
  const counters = new WeakMap<Doc, { dirty: number; saved: number; failed: boolean }>()
  const freezing = new Set<number>()
  async function authorize(context: Access, p: number) {
    const user = await identity(db, context.sid)
    check(user.id === context.user.id, 401)
    context.user = { id: user.id, name: user.nickname }
    const project = await member(db, p, user.id)
    const epoch = roomIdentity(user.id, project)
    const previous = context.rooms.get(p)
    check(!previous || previous.key === epoch, 403, '项目访问状态已更新')
    return { project, epoch }
  }
  const kinds = new WeakMap<Doc, string>()
  // A closed WebSocket can still have queued awareness and document messages.
  // Keep their database access alive until Hocuspocus drains the queue.
  const draining = new Set<Promise<void>>()
  const sync = new Hocuspocus<Access>({
    debounce: 250,
    maxDebounce: 1300,
    async connected({ connection }) {
      connection.onClose(() => {
        const pending = connection.waitForPendingMessages()
        draining.add(pending)
        const done = () => draining.delete(pending)
        void pending.then(done, done)
      })
    },
    async onAuthenticate({ context, documentName, token, connectionConfig }) {
      check(/^[1-9]\d{0,9}:[1-9]\d{0,9}$/.test(documentName), 403)
      const [p, r] = documentName.split(':').map(Number)
      const { project, epoch } = await authorize(context, p)
      check(token === epoch && !freezing.has(p), 403)
      connectionConfig.readOnly = !!project.archived
      await one(db, 'SELECT id FROM resources WHERE project=$1 AND id=$2', [p, r])
      if (!context.rooms.has(p))
        context.rooms.set(p, {
          key: epoch,
          stop: ctx.trackAccess(
            { uid: context.user.id, sid: context.sid, project: p, writing: true },
            () => context.close(),
          ),
        })
    },
    async beforeHandleMessage({ documentName, context, document, connection }) {
      const p = Number(documentName.split(':')[0])
      await history.before(document, connection)
      try {
        const { project } = await authorize(context, p)
        connection.readOnly = !!project.archived || freezing.has(p)
      } catch (error) {
        history.after(connection)
        throw error
      }
    },
    async afterHandleMessage({ connection }) {
      history.after(connection)
    },
    async beforeHandleAwareness({ context, states }) {
      if (context)
        for (const state of states.values()) {
          const user = context.user
          state.user = { ...user, color: color(user.id), colorLight: color(user.id) + '33' }
        }
    },
    async onLoadDocument({ documentName, document }) {
      const { snapshot, kind } = await one(db, 'SELECT snapshot,kind FROM resources WHERE id=$1', [
        documentName.split(':')[1],
      ])
      kinds.set(document, kind)
      return snapshot || undefined
    },
    async afterLoadDocument({ document }) {
      const counter = { dirty: 0, saved: 0, failed: false }
      counters.set(document, counter)
      history.track(document, kinds.get(document)!)
      document.on('update', () => counter.dirty++)
    },
    async onStoreDocument({ document, documentName }) {
      const counter = counters.get(document)!
      const revision = counter.dirty
      try {
        await history.store(document, Number(documentName.split(':')[1]))
        counter.saved = revision
        counter.failed = false
      } catch {
        counter.failed = true
        throw Error('Snapshot write failed')
      }
    },
    async onStateless({ payload, connection, document }) {
      if (payload === 'retry') {
        const last = sync.failedStores.get(document.name)
        if (last && counters.get(document)?.failed) void sync.storeDocumentHooks(document, last, true)
        return
      }
      if (!/^\d{1,16}$/.test(payload)) return
      const state = counters.get(document)!
      const status = state.failed ? 'failed' : state.dirty === state.saved ? 'saved' : 'pending'
      connection.sendStateless(status + ':' + payload)
    },
  })
  const history = documentHistory(ctx, (name) => sync.documents.get(name))
  app.get('/collab', { websocket: true }, (socket, req) => {
    const close = () => socket.close(1008, 'session ended')
    const context: Access = { sid: req.sid, user: req.user, rooms: new Map(), close }
    const client = sync.handleConnection(socket, new Request(req.origin + '/collab'), context)
    const unregister = ctx.trackAccess({ uid: req.user.id, sid: req.sid }, close)
    const timer = setInterval(() => {
      for (const p of context.rooms.keys()) void authorize(context, p).catch(close)
    }, 10000)
    socket.on('message', (data) => client.handleMessage(data as Buffer))
    socket.on('close', () => {
      clearInterval(timer)
      unregister()
      for (const { stop } of context.rooms.values()) stop()
      context.rooms.clear()
      client.handleClose()
    })
    socket.on('pong', () => client.touch())
  })
  app.addHook('onClose', async () => {
    await Promise.allSettled(draining)
    await sync.destroy()
    await Promise.allSettled(draining)
  })
  // Acquire room locks before database locks, in the same order as a version restore.
  // Once buffered edits are persisted, commit the archive before letting any editor resume.
  async function quiesce<T>(p: number, run: () => Promise<T>) {
    check(!freezing.has(p), 409, '项目状态正在变更')
    freezing.add(p)
    const release: (() => void)[] = []
    try {
      for (const [key, doc] of sync.documents) {
        if (!key.startsWith(p + ':')) continue
        release.push(await history.enter(doc))
        const state = counters.get(doc)
        if (!state || state.saved === state.dirty) continue
        try {
          await history.persist(doc, Number(key.split(':')[1]))
          state.saved = state.dirty
          state.failed = false
        } catch {
          state.failed = true
          check(false, 409, '仍有协作内容未保存，请稍后再试')
        }
      }
      return await run()
    } finally {
      freezing.delete(p)
      for (const unlock of release) unlock()
    }
  }
  return Object.assign((name: string) => sync.documents.get(name), { quiesce })
}
