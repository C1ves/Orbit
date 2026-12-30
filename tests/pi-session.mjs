import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { roomIdentity } from '@orbit/contracts'
import { HocuspocusProvider } from '@hocuspocus/provider'
import WebSocket from 'ws'
import * as Y from 'yjs'

export async function login(f, credentials, op = 'login') {
  const tab = randomUUID()
  const headers = { 'x-orbit': '1', 'x-orbit-tab': tab }
  const result = await f.inject({
    method: 'POST',
    url: '/api/auth/' + op,
    headers: { ...headers, origin: f.address },
    payload: credentials,
  })
  assert.equal(result.statusCode, 200, result.body)
  const cookie = result.headers['set-cookie'].split(';')[0]
  const api = async (path, payload, status = 200, method = payload ? 'POST' : 'GET') => {
    const res = await f.inject({
      method,
      url: '/api' + path,
      payload,
      headers: { ...headers, origin: f.address, cookie },
    })
    if (Array.isArray(status)) assert.ok(status.includes(res.statusCode), res.body.slice(0, 160))
    else assert.equal(res.statusCode, status, res.body.slice(0, 160))
    return path.endsWith('/chat') && status === 200
      ? res.body
          .trim()
          .split('\n')
          .map((x) => JSON.parse(x))
      : res.json()
  }
  return Object.assign(api, { cookie, tab })
}

// Connect just like useRoom, including a real authenticated WebSocket. The
// acknowledgement means the room saw the edit, not that PostgreSQL saved it.
export async function room(f, api, project, resource) {
  const { user, projects } = await api('/me')
  const doc = new Y.Doc()
  const provider = new HocuspocusProvider({
    url: f.address.replace('http:', 'ws:') + '/collab',
    name: project + ':' + resource,
    token: roomIdentity(
      user.id,
      projects.find((p) => p.id === project),
    ),
    document: doc,
    WebSocketPolyfill: class extends WebSocket {
      constructor(url) {
        super(url, { headers: { origin: f.address, cookie: api.cookie } })
      }
    },
  })
  const sync = async () => {
    for (let i = 0; i < 250; i++) {
      if (provider.synced && !provider.hasUnsyncedChanges) return
      await delay(20)
    }
    throw Error('Room did not acknowledge the update')
  }
  // Finish the initial save before pendingEdit locks the resource row. Otherwise
  // that save can hold the room lock while waiting for the test's SQL lock.
  let ticket = 0
  const saved = async () => {
    await sync()
    const id = String(++ticket)
    let status
    const receive = ({ payload }) => {
      if (payload.endsWith(':' + id)) status = payload
    }
    provider.on('stateless', receive)
    try {
      for (let i = 0; i < 100; i++) {
        provider.sendStateless(id)
        await delay(50)
        if (status === 'saved:' + id) return
        if (status === 'failed:' + id) throw Error('Room snapshot write failed')
      }
      throw Error('Room did not persist the initial edit')
    } finally {
      provider.off('stateless', receive)
    }
  }
  const close = async () => {
    const socket = provider.configuration.websocketProvider.webSocket
    const closed =
      socket && socket.readyState !== WebSocket.CLOSED
        ? new Promise((resolve) => socket.once('close', resolve))
        : undefined
    provider.destroy()
    doc.destroy()
    await closed
  }
  try {
    await sync()
    return { doc, sync, saved, close }
  } catch (error) {
    await close()
    throw error
  }
}

export async function pendingEdit(f, resource, run) {
  const client = await f.db.connect()
  try {
    await client.query('BEGIN')
    await client.query('SELECT id FROM resources WHERE id=$1 FOR UPDATE', [resource])
    await run()
  } finally {
    await client.query('ROLLBACK')
    client.release()
  }
}
