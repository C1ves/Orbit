import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { assertAgentPayload } from './agent-contract.mjs'
export function client(f, token) {
  let root = ''
  async function call(
    path,
    data,
    status = 200,
    { key = randomUUID(), method = data ? 'POST' : 'GET', extra = {} } = {},
  ) {
    const form = data instanceof FormData
    const url = path.startsWith('/') ? f.address + (path.startsWith('/api/') ? '' : root) + path : path
    assert.equal(new URL(url).origin, f.address)
    const response = await fetch(url, {
      method,
      headers: {
        authorization: 'Bearer ' + token,
        ...(data && key ? { 'Idempotency-Key': key } : {}),
        ...(data && !form ? { 'Content-Type': 'application/json' } : {}),
        ...extra,
      },
      body: form ? data : data ? JSON.stringify(data) : undefined,
      redirect: 'error',
    })
    const raw = await response.text()
    assert.ok(!raw.includes(token))
    const payload = JSON.parse(raw)
    assert.ok(
      [status].flat().includes(response.status),
      [method, new URL(url).pathname, response.status, payload.code, payload.message]
        .filter(Boolean)
        .join(' '),
    )
    if (response.status >= 400) {
      assert.equal(payload.requestId, response.headers.get('x-request-id'))
      assert.ok(payload.requestId && payload.code && payload.message)
    }
    if (response.status === 429) assert.ok(Number(response.headers.get('retry-after')) > 0)
    if (response.ok) assertAgentPayload(method, url, payload)
    return payload
  }
  return Object.assign(call, {
    async init() {
      const info = await call('/api/v1/me')
      assert.equal(info.project.api, f.address + '/api/v1/projects/' + info.project.id)
      root = new URL(info.project.api).pathname
      return info
    },
  })
}

export function file(sample) {
  const data = new FormData()
  data.set('file', new Blob([sample.buffer], { type: sample.mimeType }), sample.name)
  return data
}
