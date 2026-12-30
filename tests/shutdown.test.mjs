import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { connect } from 'node:net'
import { randomUUID } from 'node:crypto'
import WebSocket from 'ws'
import { fixture } from './fixture.mjs'
import { login, pendingEdit, room } from './pi-session.mjs'

test('shutdown releases idle transports but waits for the last collaboration write', async (t) => {
  const f = await fixture()
  t.after(() => f.cleanup())
  const account = { name: 'editor', password: randomUUID() }
  const api = await login(f, account, 'register')
  const { id: p } = await api('/projects', { name: '运行手册' })
  const project = '/projects/' + p
  const { id: r } = await api(project + '/resources', {
    key: randomUUID(),
    kind: 'doc',
    name: '交接',
    content: '第一班',
  })
  const editor = await room(f, api, p, r)
  const headers = { origin: f.address, cookie: api.cookie }
  const signal = AbortSignal.timeout(8000)
  const subscribe = () => fetch(f.address + '/api' + project + '/events', { headers, signal })
  const events = await subscribe()
  assert.equal(events.status, 200)
  // One speculative browser connection and one suspended WebSocket peer.
  const idle = connect({ host: '127.0.0.1', port: Number(new URL(f.address).port) })
  const paused = new WebSocket(f.address.replace('http:', 'ws:') + '/collab', { headers })
  try {
    await Promise.all([once(idle, 'connect', { signal }), once(paused, 'open', { signal })])
    paused.pause()
    const serverClosed = once(f.app.server, 'close', { signal })
    let closing
    await pendingEdit(f, r, async () => {
      const text = editor.doc.getText('source')
      text.insert(text.length, '、第二班')
      await editor.sync()
      const sockets = [idle, ...f.app.websocketServer.clients]
      const disconnected = sockets.map((socket) => once(socket, 'close', { signal }))
      // Let a normal response complete during shutdown. Also start a stream
      // whose membership check is still pending when preClose runs.
      const requested = once(f.app.server, 'request', { signal })
      const loading = fetch(f.address + '/api' + project + '/board', { headers, signal })
      await requested
      const received = once(f.app.server, 'request', { signal })
      const joining = subscribe()
      await received
      let closed = false
      closing = f.app.close().then(() => {
        closed = true
      })
      await Promise.all(disconnected)
      const board = await loading
      assert.equal(board.status, 200)
      assert.equal((await board.json()).project.id, p)
      assert.match(await events.text(), /"online"/)
      const late = await joining
      assert.equal(late.status, 200)
      assert.equal(await late.text(), '')
      assert.equal(closed, false, 'the snapshot row is still locked')
    })
    await Promise.all([closing, serverClosed])
  } finally {
    idle.destroy()
    paused.terminate()
    f.app.server.closeIdleConnections()
    await editor.close()
  }
  await f.restart()
  const reopened = await room(f, await login(f, account), p, r)
  try {
    assert.equal(reopened.doc.getText('source').toString(), '第一班、第二班')
  } finally {
    await reopened.close()
  }
})
