import { test } from 'node:test'
import assert from 'node:assert/strict'
import dns from 'node:dns'
import { createServer } from 'node:http'
import { once } from 'node:events'
import undici from 'undici'
import { modelFetch, ModelConnectionError } from '../apps/api/src/pi/network.ts'
import { restrictedFetch } from '../apps/api/src/pi/provider.ts'
import { safeOutcome } from '../apps/api/src/pi/usage.ts'
import { instructions } from '../apps/api/src/pi/skills.ts'
import { skills } from '@orbit/contracts'

const url = 'https://transport.orbit.invalid'
const target = { baseUrl: url, protocol: 'openai-completions' }

test('all Pi skills ship with the server and can be read without a provider', async () => {
  const names = Object.keys(skills)
  const available = await instructions(names)
  assert.ok(names.length)
  for (const name of names) assert.ok(available.load(name))
})

function approvedHost(t) {
  const previous = process.env.PI_TRUSTED_HOSTS
  process.env.PI_TRUSTED_HOSTS = new URL(url).hostname
  t.after(() => {
    if (previous === undefined) delete process.env.PI_TRUSTED_HOSTS
    else process.env.PI_TRUSTED_HOSTS = previous
  })
}

// Intercept DNS only. Mixing Node fetch with a newer npm dispatcher breaks
// *before* this lookup, even if every synthetic upstream test passes.
test('real Undici dispatch reaches the guarded DNS lookup for both Pi protocols', async (t) => {
  approvedHost(t)
  const dnsLookups = t.mock.method(dns, 'lookup', (_host, _options, done) => {
    process.nextTick(done, Object.assign(Error('test DNS'), { code: 'ENOTFOUND' }))
  })
  for (const [protocol, path] of [
    ['openai-completions', '/chat/completions'],
    ['anthropic-messages', '/v1/messages'],
  ]) {
    await assert.rejects(
      restrictedFetch({ ...target, protocol })(url + path, { method: 'POST', body: '{}' }),
      /无法解析模型服务域名/,
    )
  }
  assert.equal(dnsLookups.mock.callCount(), 2)
  for (const call of dnsLookups.mock.calls) assert.equal(call.arguments[0], new URL(url).hostname)
})

// Directly exercise the low-level transport on an ephemeral local socket.
// No project, key or production host is used. No global fetch replacement.
test('npm fetch and dispatcher stream real HTTP, preserve native Requests and refuse redirects', async (t) => {
  const requests = []
  const finish = Promise.withResolvers()
  const server = createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    requests.push([req.url, req.method, req.headers['x-test'], body])
    if (req.url === '/redirect') {
      res.writeHead(307, { location: '/unexpected' })
      return res.end()
    }
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    res.write('data: start\n\n')
    await finish.promise
    res.end('data: [DONE]\n\n')
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    finish.resolve()
    server.close()
    server.closeAllConnections()
  })
  const address = 'http://127.0.0.1:' + server.address().port
  const request = new Request(address + '/stream', {
    method: 'POST',
    body: '{}',
    headers: { 'x-test': 'yes' },
    signal: AbortSignal.timeout(4000),
  })
  const response = await modelFetch(request)
  assert.equal(response.status, 200)
  const reader = response.body.getReader()
  const decode = async () => new TextDecoder().decode((await reader.read()).value)
  assert.equal(await decode(), 'data: start\n\n')
  finish.resolve()
  assert.equal(await decode(), 'data: [DONE]\n\n')
  assert.equal((await reader.read()).done, true)
  await assert.rejects(modelFetch(address + '/redirect', { redirect: 'follow' }), ModelConnectionError)
  assert.deepEqual(requests, [
    ['/stream', 'POST', 'yes', '{}'],
    ['/redirect', 'GET', undefined, ''],
  ])
})

test('Pi transport distinguishes local, DNS, TLS and HTTP failures without exposing payloads', async (t) => {
  approvedHost(t)
  const request = restrictedFetch(target)
  const send = () => request(url + '/chat/completions', { method: 'POST', body: '{}' })
  const marker = 'private-upstream-response'
  let simulate
  const spy = t.mock.method(undici, 'fetch', async () => simulate())
  for (const [cause, expected] of [
    [new undici.errors.InvalidArgumentError('invalid onRequestStart method'), /请求组件不兼容/],
    ['ENOTFOUND', /域名/],
    ['CERT_HAS_EXPIRED', /证书/],
    ['ECONNRESET', /服务器网络/],
    ['UND_ERR_HEADERS_TIMEOUT', /超时/],
    [401, /密钥/],
    [402, /余额/],
    [403, /权限/],
    [429, /频繁/],
  ]) {
    simulate = () => {
      if (typeof cause === 'number') return new Response(marker, { status: cause })
      throw new TypeError(marker, {
        cause: typeof cause === 'string' ? Object.assign(Error(marker), { code: cause }) : cause,
      })
    }
    const before = spy.mock.callCount()
    await assert.rejects(send(), (error) => {
      assert.ok(error instanceof ModelConnectionError)
      assert.match(error.message, expected)
      assert.doesNotMatch(error.message, /private-upstream-response/)
      assert.equal(safeOutcome(error.message), error.message)
      return true
    })
    assert.equal(spy.mock.callCount() - before, 1)
  }
  const before = spy.mock.callCount()
  simulate = () => {
    throw new TypeError(marker, { cause: new undici.errors.ConnectTimeoutError() })
  }
  await assert.rejects(send(), /超时/)
  assert.equal(spy.mock.callCount() - before, 2)
})
