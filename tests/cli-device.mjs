import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { link, mkdtemp, readFile, rm, symlink, unlink } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { roomIdentity } from '@orbit/contracts'
import { login } from './pi-session.mjs'

process.env.PI_FORCE_OFF = '1'
process.env.NODE_ENV = 'test'
const { fixture } = await import('./fixture.mjs')
const secret = /(?:odc|orb)_[a-zA-Z0-9_-]{43}/
const exe = resolve(
  process.env.ORBIT_CLI_EXE || 'clients/windows/Cli/bin/Release/net10.0/win-x64/publish/orbit.exe',
)

async function setup(t) {
  const dir = await mkdtemp(join(tmpdir(), 'orbit-cli-device-'))
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 6, retryDelay: 200 }))
  return dir
}
function client(cwd, config = join(cwd, 'config')) {
  return async (args, options = {}) => {
    const env = { ...process.env, ORBIT_CLI_CONFIG_DIR: config }
    delete env.ORBIT_API_TOKEN
    delete env.ORBIT_URL
    Object.assign(env, options.env)
    const child = spawn(exe, args.map(String), { cwd, env, windowsHide: true, timeout: 48000 })
    let output = '',
      hints = '',
      response
    child.stdout.setEncoding('utf8').on('data', (chunk) => (output += chunk))
    child.stderr.setEncoding('utf8').on('data', (chunk) => {
      hints += chunk
      if (!options.approve || response || !hints.includes('\n')) return
      response = Promise.resolve()
        .then(() => {
          assert.ok(!secret.test(hints), 'a secret reached the login prompt')
          const prompt = JSON.parse(hints)
          assert.equal(prompt.event, 'verification')
          assert.match(prompt.userCode, /^[A-Z0-9]{4}-[A-Z0-9]{4}$/)
          return options.approve(prompt)
        })
        .catch((error) => {
          child.kill()
          return error
        })
    })
    const closed = once(child, 'close')
    child.stdin.on('error', () => {})
    child.stdin.end(options.input || '')
    const [code] = await closed
    if (response) {
      const error = await response
      if (error instanceof Error) throw error
    }
    assert.ok(!secret.test(output + hints), 'a secret reached the CLI output')
    if (args[0] !== 'login') assert.equal(hints, '')
    if (options.approve) assert.ok(response, 'missing confirmation event')
    if (options.hints) options.hints(hints)
    assert.equal(output.trim().split(/\r?\n/).length, 1)
    const result = JSON.parse(output)
    assert.equal(
      code,
      options.exit ?? 0,
      args[0] + ' ' + (result.error?.code ?? '') + ' returned ' + code,
    )
    assert.equal(result.ok, code === 0)
    return result
  }
}
const device = (server) => ['login', '--no-browser', '--server', server, '--json']

async function accounts(t, dir) {
  process.env.ORBIT_UPLOADS = join(dir, 'files')
  const f = await fixture()
  t.after(() => f.cleanup())
  const register = (name) => login(f, { name, password: randomUUID() }, 'register')
  const owner = await register('orbit_author')
  const member = await register('orbit_reader')
  const p = (await owner('/projects', { name: '海报设计' })).id
  const q = (await owner('/projects', { name: '共享资料' })).id
  await member('/projects/join', { code: (await owner('/projects/' + p + '/invites', {})).code })
  const approve = (api, id) => async (prompt) => {
    assert.equal(prompt.verificationUri, f.address + '/device')
    assert.equal(prompt.interval, 3)
    assert.equal(prompt.expiresIn, 600)
    const user_code = prompt.userCode
    const record = await api('/device/inspect', { user_code })
    const action = { id: record.id, user_code, approve: id != null }
    if (id != null) {
      const { project } = await api('/projects/' + id + '/board')
      const { user } = await api('/me')
      Object.assign(action, {
        name: record.device_name,
        preset: 'full',
        days: 1,
        project: id,
        membership: roomIdentity(user.id, project),
        expectedManage: project.manage,
      })
    }
    await api('/device/decision', action)
  }
  return { f, p, q, owner, member, approve }
}

test('Windows device approvals, account/project scoping, replacement and explicit revocation', async (t) => {
  const dir = await setup(t)
  const { f, p, q, owner, member, approve } = await accounts(t, dir)
  const config = join(dir, 'profiles'),
    run = client(dir, config)
  const loginAs = (api, id, options = {}) =>
    run(device(f.address), { approve: approve(api, id), ...options })
  const author = (await owner('/me')).user.id
  const reader = (await member('/me')).user.id
  const revoked = async (id) =>
    (
      await f.db.query(
        'SELECT revoked IS NOT NULL AS value FROM agent_grants WHERE id=$1 AND device_issued',
        [id],
      )
    ).rows[0].value
  assert.equal((await run(['auth', 'status'], { exit: 3 })).error.code, 'NOT_LOGGED_IN')
  assert.equal((await loginAs(owner, null, { exit: 4 })).error.code, 'ACCESS_DENIED')
  const first = (await loginAs(owner, p)).data
  assert.equal(first.user.id, author)
  assert.equal(first.project.id, p)
  assert.equal(first.source, 'device')
  assert.equal(first.storage, 'dpapi-current-user')
  assert.equal(await revoked(first.agent.id), false)
  const saved = join(config, 'accounts.v1')
  const bytes = await readFile(saved)
  assert.ok(
    !bytes.includes(Buffer.from(f.address)) && !secret.test(bytes.toString()),
    'expected encrypted profile',
  )
  assert.equal((await run(['auth', 'status', '--json'])).data.agent.id, first.agent.id)
  assert.equal((await run(['me'])).data.user.id, author)
  await run(['inbox', '--project', p])
  await run(['inbox', '--project', q], { exit: 4 })
  await run(['use', q], { exit: 3 })
  const second = (await loginAs(owner, q)).data
  assert.equal((await run(['projects'])).data.items.length, 2)
  assert.equal((await run(['use', p])).data.project.id, p)
  const third = (await loginAs(member, p)).data
  assert.equal(third.user.id, reader)
  assert.equal((await run(['projects'])).data.items.length, 1)
  await run(['use', q], { exit: 3 })
  assert.equal(
    (await run(['use', q, '--account', author, '--server', f.address])).data.agent.id,
    second.agent.id,
  )
  const manual = await owner('/projects/' + p + '/agents', {
    name: '独立自动化测试',
    preset: 'read',
    days: 1,
  })
  const env = { ORBIT_URL: f.address, ORBIT_API_TOKEN: manual.token }
  assert.equal((await run(['auth', 'status'], { env })).data.source, 'environment')
  assert.equal((await run(['me'], { env })).data.project.id, p)
  await run(['logout'], { env, exit: 2 })
  await run(['use', p], { env, exit: 2 })
  await run(['me'], { env: { ORBIT_URL: f.address }, exit: 3 })
  await run(['me'], { env: { ORBIT_API_TOKEN: manual.token }, exit: 2 })
  await run(['me'], { env: { ORBIT_URL: '', ORBIT_API_TOKEN: '' }, exit: 2 })
  await run(['auth', 'status'], { env: { ORBIT_URL: f.address, ORBIT_API_TOKEN: '' }, exit: 3 })
  await run(device(f.address), { env, exit: 2 })
  assert.equal((await run(['me'])).data.project.id, q)
  const replaced = (await loginAs(owner, p)).data
  assert.notEqual(first.agent.id, replaced.agent.id)
  assert.equal(await revoked(first.agent.id), true)
  assert.equal(await revoked(second.agent.id), false)
  assert.equal(await revoked(third.agent.id), false)
  const denied = join(dir, 'denied')
  await symlink(config, denied, 'junction')
  await client(dir, denied)(['auth', 'status'], { exit: 7 })
  const alias = join(dir, 'also-accounts')
  await link(saved, alias)
  await run(['auth', 'status'], { exit: 7 })
  await unlink(alias)
  await run(['logout', '--project', q], { exit: 4 })
  await run(['logout'])
  assert.equal(await revoked(replaced.agent.id), true)
  await run(['auth', 'status'], { exit: 3 })
  await run(['use', p, '--account', reader])
  await run(['logout'])
  await run(['use', q, '--account', author])
  await run(['logout'])
  await assert.rejects(readFile(saved), { code: 'ENOENT' })
  assert.equal(await revoked(second.agent.id), true)
  assert.equal(await revoked(third.agent.id), true)
  assert.equal((await run(['me'], { env })).data.agent.id, manual.grant.id)
})

test('Device-code polling, strict origin, hidden credentials and failed revocation recovery', async (t) => {
  const dir = await setup(t)
  const run = client(dir)
  const code = 'odc_' + randomBytes(32).toString('base64url')
  let access = 'orb_' + randomBytes(32).toString('base64url')
  let mode = 'foreign',
    site,
    started,
    revocations = 0
  const polls = [],
    errors = []
  const server = createServer(async (req, res) => {
    const output = (data, status = 200) => {
      res.writeHead(status, {
        'content-type': 'application/json',
        'set-cookie': 'session=unused; Path=/',
      })
      res.end(JSON.stringify(data))
    }
    try {
      const path = req.url
      assert.ok(!req.headers.cookie && !req.headers['x-orbit'] && !req.headers['x-orbit-user'])
      assert.ok(!secret.test(path))
      const chunks = []
      for await (const chunk of req) chunks.push(chunk)
      const body = Buffer.concat(chunks).toString()
      if (path === '/api/device/code' || path === '/api/device/token') {
        assert.equal(req.method, 'POST')
        assert.ok(!req.headers.authorization)
        assert.match(req.headers['content-type'], /^application\/x-www-form-urlencoded/)
        const fields = new URLSearchParams(body)
        assert.equal(fields.get('client_id'), 'orbit-cli')
        if (path.endsWith('/code')) {
          assert.equal(fields.get('device_name'), 'Orbit CLI · Windows')
          started = performance.now()
          if (mode === 'redirect') return res.writeHead(307, { location: '/device' }).end()
          return output({
            device_code: code,
            user_code: 'BCDF-GHJK',
            interval: 1,
            expires_in: mode === 'expiry' ? 1 : 45,
            verification_uri:
              mode === 'foreign'
                ? 'https://other.example/device'
                : site + (mode === 'query' ? '/device?extra=1' : '/device'),
          })
        }
        assert.ok(fields.get('device_code') === code)
        assert.equal(fields.get('grant_type'), 'urn:ietf:params:oauth:grant-type:device_code')
        polls.push(performance.now())
        if (mode === 'pending' && polls.length < 4)
          return output({ error: polls.length === 2 ? 'slow_down' : 'authorization_pending' }, 400)
        if (mode === 'denied') return output({ error: 'access_denied', error_description: code }, 400)
        if (mode === 'invalid') return output({ error: 'invalid_grant', error_description: access }, 400)
        return output({
          access_token: access,
          token_type: 'Bearer',
          scope: 'tasks:read',
          expires_in: 3600,
        })
      }
      if (path === '/api/device/revoke') {
        assert.equal(req.method, 'POST')
        assert.ok(!body && req.headers.authorization?.startsWith('Bearer '))
        revocations++
        return mode === 'unavailable' || mode === 'cleanup_failed'
          ? output({ message: access }, 503)
          : output({ ok: true })
      }
      assert.equal(path, '/api/v1/me')
      assert.equal(req.method, 'GET')
      assert.ok(req.headers.authorization === 'Bearer ' + access)
      if (mode === 'identity_failed' || mode === 'cleanup_failed')
        return output({ code: 'DENIED', message: access }, 403)
      return output({
        user: { id: mode === 'changed' ? 2 : 1 },
        project: { id: 1, api: site + '/api/v1/projects/1' },
      })
    } catch (error) {
      errors.push(error.name)
      output({ error: 'invalid_request' }, 400)
    }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  site = 'http://127.0.0.1:' + server.address().port
  t.after(() => server.close())
  for (const bad of [
    'http://orbit.example',
    'http://localhost.example',
    'https://example.test/api',
    'https://user@orbit.example',
    'https://example.test?redirect',
    'file:///tmp',
  ]) {
    await run(device(bad), { exit: 2 })
  }
  assert.equal(
    (await run(device(site), { exit: 9, hints: (value) => assert.equal(value, '') })).error.code,
    'INVALID_RESPONSE',
  )
  mode = 'query'
  await run(device(site), { exit: 9, hints: (value) => assert.equal(value, '') })
  mode = 'redirect'
  assert.equal((await run(device(site), { exit: 9 })).error.code, 'REDIRECT_BLOCKED')
  mode = 'expiry'
  assert.equal(
    (
      await run(['login', '--no-browser'], {
        exit: 3,
        input: site + '\n',
        hints: (value) => assert.match(value, /BCDF-GHJK/),
      })
    ).error.code,
    'DEVICE_EXPIRED',
  )
  assert.equal(polls.length, 0)
  mode = 'pending'
  await run(device(site))
  assert.ok(
    polls[0] - started >= 980 &&
      polls[1] - polls[0] >= 980 &&
      polls[2] - polls[1] >= 5980 &&
      polls[3] - polls[2] >= 5980,
    'respect interval and slow_down',
  )
  mode = 'denied'
  await run(device(site), { exit: 4 })
  mode = 'invalid'
  await run(device(site), { exit: 3 })
  const active = access
  mode = 'identity_failed'
  access = 'orb_' + randomBytes(32).toString('base64url')
  assert.equal((await run(device(site), { exit: 4 })).error.message, '[REDACTED]')
  assert.equal(revocations, 1)
  mode = 'cleanup_failed'
  access = 'orb_' + randomBytes(32).toString('base64url')
  assert.equal((await run(device(site), { exit: 4 })).error.code, 'LOGIN_INCOMPLETE')
  assert.equal(revocations, 2)
  access = active
  mode = 'restored'
  await run(['auth', 'status'])
  mode = 'changed'
  await run(['inbox'], { exit: 4 })
  mode = 'unavailable'
  access = 'orb_' + randomBytes(32).toString('base64url')
  assert.ok((await run(device(site))).data.warning)
  await run(['logout'], { exit: 8 })
  await run(['auth', 'status'])
  mode = 'restored'
  await run(['logout'])
  assert.deepEqual(errors, [])
})

test('Equal IDs across services stay distinct, and stale use cannot restore a logged-out project', async (t) => {
  const dir = await setup(t),
    run = client(dir)
  const attempted = []
  async function service() {
    let site,
      hold,
      revoked = false
    const code = 'odc_' + randomBytes(32).toString('base64url')
    const token = 'orb_' + randomBytes(32).toString('base64url')
    const app = createServer(async (req, res) => {
      const reply = (data, status = 200) => {
        res.writeHead(status, { 'content-type': 'application/json' })
        res.end(JSON.stringify(data))
      }
      const chunks = []
      for await (const chunk of req) chunks.push(chunk)
      if (req.url === '/api/device/code')
        return reply({
          device_code: code,
          user_code: 'BCDF-GHJK',
          interval: 1,
          expires_in: 45,
          verification_uri: site + '/device',
        })
      if (req.url === '/api/device/token') {
        if (new URLSearchParams(Buffer.concat(chunks).toString()).get('device_code') === code)
          return reply({
            access_token: token,
            token_type: 'Bearer',
            scope: 'tasks:read',
            expires_in: 3600,
          })
      } else if (req.headers.authorization === 'Bearer ' + token) {
        if (req.url === '/api/device/revoke') {
          revoked = true
          return reply({ ok: true })
        }
        if (req.url === '/api/v1/me' && !revoked) {
          const gate = hold
          hold = undefined
          if (gate) {
            gate.entered.resolve()
            await gate.resume.promise
          }
          return reply({ user: { id: 1 }, project: { id: 8, api: site + '/api/v1/projects/8' } })
        }
      }
      attempted.push(req.method)
      reply({ error: 'unauthorized' }, 401)
    })
    app.listen(0, '127.0.0.1')
    await once(app, 'listening')
    site = 'http://127.0.0.1:' + app.address().port
    t.after(() => app.close())
    return {
      site,
      revoked: () => revoked,
      pause: () => (hold = { entered: Promise.withResolvers(), resume: Promise.withResolvers() }),
    }
  }
  const [a, b, c] = await Promise.all([service(), service(), service()])
  const signIn = async (remote) => {
    const auth = (await run(device(remote.site))).data
    assert.equal(auth.server, remote.site)
    assert.equal(auth.project.id, 8)
  }
  // A single local vault must retain all three grants despite concurrent saves.
  await Promise.all([a, b, c].map(signIn))
  const choose = (remote) => run(['use', 8, '--server', remote.site, '--account', 1])
  assert.equal((await choose(a)).data.server, a.site)
  await run(['logout'])
  assert.ok(a.revoked() && !b.revoked() && !c.revoked())
  await run(['auth', 'status'], { exit: 3 })
  assert.equal((await run(['use', 8], { exit: 6 })).error.code, 'AMBIGUOUS_ACCOUNT')
  await run(['projects', '--account', 1], { exit: 6 })
  assert.equal((await choose(b)).data.server, b.site)
  const hold = b.pause()
  const stale = run(['use', 8], { exit: 3 })
  try {
    assert.equal(
      await Promise.race([hold.entered.promise.then(() => true), stale.then(() => false)]),
      true,
    )
    await run(['logout'])
    assert.ok(b.revoked() && !c.revoked())
  } finally {
    hold.resume.resolve()
    await stale
  }
  await run(['auth', 'status'], { exit: 3 })
  assert.equal((await run(['projects'])).data.server, c.site)
  assert.equal((await choose(c)).data.server, c.site)
  await run(['logout'])
  assert.ok(c.revoked())
  assert.deepEqual(attempted, [])
})

if (process.env.ORBIT_CLI_LINUX)
  test('Linux self-contained device CLI in an isolated container', async (t) => {
    const dir = await setup(t)
    const context = await accounts(t, dir)
    const { linux } = await import('./cli-device-linux.mjs')
    const exe = resolve(process.env.ORBIT_CLI_LINUX)
    await linux({ ...context, exe })
    if (process.env.ORBIT_CLI_KEYRING_IMAGE)
      await linux({ ...context, exe, image: process.env.ORBIT_CLI_KEYRING_IMAGE })
  })
