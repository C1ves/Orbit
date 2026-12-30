import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID, randomBytes } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { TOTP } from 'otpauth'
import { fixture } from './fixture.mjs'
import { bootstrapAdmin } from '../apps/api/src/bootstrapAdmin.ts'
import { hashPassword, matchesPassword } from '../apps/api/src/password.ts'
import { digest } from '../apps/api/src/db.ts'
import { manageLocally } from '../apps/api/src/security/management.ts'
import { privateTerminal } from '../apps/api/src/security/terminal.ts'

process.env.PI_MODE = 'off'
process.env.NODE_ENV = 'test'
delete process.env.ORBIT_ADMIN_PASSWORD_HASH

// Keep the test report free of raw cookies, codes, hashes and credentials,
// including assertion errors. Only endpoint, status and fixed labels are reported.
function browser(f) {
  const jar = new Map()
  async function send(path, body, status = 200) {
    const r = await fetch(f.address + '/api' + path, {
      headers: {
        origin: f.address,
        'x-orbit': '1',
        cookie: [...jar].map(([k, v]) => k + '=' + v).join('; '),
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      method: body ? 'POST' : 'GET',
      body: body ? JSON.stringify(body) : undefined,
    })
    assert.equal(r.headers.get('cache-control'), 'no-store')
    if (status !== null)
      assert.equal(r.status, status, path + ' expected ' + status + ' got ' + r.status)
    const cookies = r.headers.getSetCookie()
    for (const raw of cookies) {
      const [name, value] = raw.split(';')[0].split('=')
      if (value) {
        assert.ok(raw.includes('HttpOnly') && raw.includes('SameSite='))
        jar.set(name, value)
      } else jar.delete(name)
    }
    return { status: r.status, data: await r.json() }
  }
  const api = async (...args) => (await send(...args)).data
  return { send, api, has: (key) => jar.has(key) }
}

test('security: local setup, password recovery, restricted sessions and administrative changes', async (t) => {
  const f = await fixture()
  t.after(() => f.cleanup())
  const query = (sql, ...params) => f.db.query(sql, params)
  const read = async (sql, ...params) => (await query(sql, ...params)).rows[0]
  const a = browser(f),
    b = browser(f),
    member = browser(f),
    other = browser(f)
  const admin = { name: 'admin', password: randomUUID() },
    user = { name: 'xiaonan', password: randomUUID() }
  const sensitive = [admin.password, user.password]
  let root, target, uid, project
  const action = (name, body = { reason: '本人申请' }, status = 200) =>
    root.api('/admin/ops/users/' + uid + '/' + name, body, status)
  const legacyTemporary = async () => {
    await query("DELETE FROM users WHERE lower(name)='admin'")
    const created = await bootstrapAdmin(f.db, undefined, true)
    await query(
      "UPDATE users SET credential_state='temporary',credential_expires=now()+interval '15 minutes' WHERE name='admin'",
    )
    const temporary = created.takePassword?.()
    assert.ok(temporary && temporary.length >= 22)
    assert.ok(!created.takePassword?.())
    sensitive.push(temporary)
    return { name: 'admin', password: temporary }
  }
  await t.test(
    'headless setup, preset validation, expired credentials and concurrent first boot',
    async () => {
      assert.equal(privateTerminal('0.0.0.0'), false)
      assert.equal(
        (await read("SELECT credential_state FROM users WHERE name='admin'")).credential_state,
        'pending',
      )
      await query("DELETE FROM users WHERE name='admin'")
      await assert.rejects(bootstrapAdmin(f.db, 'invalid', true), /Argon2id/)
      await assert.rejects(bootstrapAdmin(f.db, '   ', true), /Argon2id/)
      await assert.rejects(bootstrapAdmin(f.db, '$argon2id$bad', true), /格式无效/)
      const hash = await hashPassword(admin.password)
      sensitive.push(hash)
      const result = await bootstrapAdmin(f.db, hash, true)
      assert.ok(result.status === 'preset' && !result.takePassword)
      await a.api('/auth/login', admin)
      await a.api('/auth/logout', {})
      const expired = await legacyTemporary()
      const before = await read("SELECT credential_expires FROM users WHERE name='admin'")
      assert.ok(before.credential_expires.getTime() - Date.now() <= 901000)
      assert.equal((await bootstrapAdmin(f.db, hash, true)).status, 'temporary')
      await f.restart()
      const retained = await read("SELECT credential_expires,password FROM users WHERE name='admin'")
      assert.equal(retained.credential_expires.getTime(), before.credential_expires.getTime())
      assert.ok(await matchesPassword(retained.password, expired.password))
      await query("UPDATE users SET credential_expires=now()-interval '1 second' WHERE name='admin'")
      await a.api('/auth/login', expired, 401)
      await query("DELETE FROM users WHERE name='admin'")
      const boots = await Promise.all([
        bootstrapAdmin(f.db, undefined, true),
        bootstrapAdmin(f.db, undefined, true),
      ])
      assert.equal(boots.filter((v) => v.takePassword).length, 1)
      const issued = boots.find((v) => v.takePassword)
      const permanent = issued.takePassword()
      assert.equal(issued.status, 'active')
      assert.equal(issued.takePassword(), undefined)
      sensitive.push(permanent)
      const login = { name: 'admin', password: permanent }
      await a.api('/auth/login', login)
      assert.ok(a.has('orbit') && !a.has('orbit_setup'))
      assert.equal((await a.api('/me')).admin, true)
      await a.api('/auth/logout', {})
      await f.restart()
      const again = await bootstrapAdmin(f.db, hash, true)
      assert.equal(again.status, 'active')
      assert.ok(!again.takePassword)
      const row = await read(
        "SELECT credential_expires,credential_state,password FROM users WHERE name='admin'",
      )
      assert.ok(
        !row.credential_expires &&
          row.credential_state === 'active' &&
          (await matchesPassword(row.password, permanent)),
      )
      await b.api('/auth/login', login)
      await b.api('/auth/logout', {})
      // Older installations can still have an unconsumed, expiring setup credential.
      const { password: temp } = await legacyTemporary()
      sensitive.push(temp)
      const results = await Promise.all(
        [a, b].map((x) => x.send('/auth/login', { name: 'admin', password: temp }, null)),
      )
      assert.deepEqual(results.map((v) => v.status).sort(), [200, 401])
      root = results[0].status === 200 ? a : b
      assert.ok(!root.has('orbit') && root.has('orbit_setup'))
      assert.equal((await root.api('/auth/step')).step, 'password')
      await root.api('/me', undefined, 401)
      await root.api('/admin', undefined, 401)
      await root.api('/projects', { name: '仅限本人' }, 401)
      await root.api('/auth/mfa/start', {}, 401)
      await root.api('/auth/mfa/confirm', { factor: '123456' }, 401)
      await root.api('/auth/initialize', { password: temp }, 400)
      const completed = await Promise.all(
        [1, 2].map(() => root.send('/auth/initialize', { password: admin.password }, null)),
      )
      assert.deepEqual(completed.map((r) => r.status).sort(), [200, 400])
      await root.api('/me', undefined, 401)
      await root.api('/auth/login', admin)
      target = (await root.api('/me')).user.id
      assert.ok((await root.api('/me')).admin)
    },
  )
  await t.test(
    'registration, legacy login, stronger passwords, visible heartbeat and daily deduplication',
    async () => {
      await other.api('/auth/register', { name: 'visitor', password: 'shorter' }, 400)
      await other.api('/auth/register', { name: 'visitor', password: '12345678' }, 400)
      await other.api(
        '/auth/register',
        { name: 'visitor', password: randomBytes(97).toString('base64url') },
        400,
      )
      await other.api('/auth/register', { name: 'visitor', password: '1234567890123456' }, 400)
      await other.api('/auth/register', { name: 'visitor', password: '!'.repeat(32) }, 400)
      await other.api('/auth/register', { ...admin, name: 'Admin' }, 409)
      await member.api('/auth/register', { ...user, admin: true })
      const me = await member.api('/me')
      assert.equal(me.admin, false)
      uid = me.user.id
      project = (await member.api('/projects', { name: '访问测试' })).id
      assert.equal((await member.api('/me')).projects[0].role, 'owner')
      await other.api('/auth/login', user)
      await member.api('/account/heartbeat', {})
      await member.api('/account/activity', {})
      await other.api('/account/heartbeat', {})
      assert.equal(
        (await read('SELECT count(*)::int AS count FROM user_days WHERE uid=$1', uid)).count,
        1,
      )
      assert.equal(
        (
          await read(
            'SELECT count(*)::int AS count FROM sessions WHERE uid=$1 AND last_seen IS NOT NULL',
            uid,
          )
        ).count,
        2,
      )
      const old = randomBytes(6).toString('base64url')
      await query('UPDATE users SET password=$2 WHERE id=$1', uid, await hashPassword(old))
      const legacy = browser(f)
      await legacy.api('/auth/login', { ...user, password: old })
      await legacy.api(
        '/account/password',
        { password: old, newPassword: randomUUID().slice(0, 7) },
        400,
      )
      await legacy.api('/account/password', { password: old, newPassword: user.password })
      await member.api('/me', undefined, 401)
      await other.api('/me', undefined, 401)
      await member.api('/auth/login', user)
      await other.api('/auth/login', user)
    },
  )
  await t.test(
    'administrator starts a request, member keeps all devices until completing it',
    async () => {
      await action('reset', { reason: '本人申请' }, 409)
      await query("UPDATE sessions SET reauthenticated=now()-interval '6 minutes' WHERE uid=$1", target)
      await action('disable', { reason: '本人申请' }, 428)
      await root.api('/account/reauth', { password: randomUUID() }, 403)
      await root.api('/account/reauth', { password: admin.password })
      const { code: old } = await member.api('/account/recovery', {})
      const { code } = await member.api('/account/recovery', {})
      sensitive.push(old, code)
      const started = await action('reset')
      assert.deepEqual(Object.keys(started).sort(), ['expires', 'ok'])
      await member.api('/me')
      await other.api('/me')
      const password = randomUUID().slice(0, 8),
        request = { name: user.name, code, password }
      sensitive.push(password)
      await browser(f).api('/auth/recover', { ...request, password: password.slice(0, 7) }, 400)
      await browser(f).api('/auth/recover', { ...request, code: old }, 400)
      await query("UPDATE user_security SET reset_expires=now()-interval '1 second' WHERE uid=$1", uid)
      await browser(f).api('/auth/recover', request, 400)
      await action('reset')
      const results = await Promise.all(
        [1, 2].map(() => browser(f).send('/auth/recover', request, null)),
      )
      assert.deepEqual(results.map((r) => r.status).sort(), [200, 400])
      await member.api('/me', undefined, 401)
      await other.api('/me', undefined, 401)
      await member.api('/auth/login', user, 401)
      user.password = password
      await member.api('/auth/login', user)
      await other.api('/auth/login', user)
      const status = await member.api('/account/security')
      assert.ok(status.resetCompleted && !status.recovery)
    },
  )
  await t.test('disable/restore revokes devices, setup grants, invites and Agent access', async () => {
    const record = await read(
      "INSERT INTO agent_grants(project,uid,name,preset,scopes,owner_scope,fingerprint,hint,expires) VALUES($1,$2,'测试助手','read','{}',false,$3,'test',now()+interval '1 day') RETURNING id",
      project,
      uid,
      digest(randomUUID()),
    )
    await query('INSERT INTO invites(project,issuer,code) VALUES($1,$2,$3)', project, uid, randomUUID())
    await member.api('/admin/ops/users/' + target + '/disable', { reason: '账号安全' }, 403)
    await root.api('/admin/ops/users/' + target + '/disable', { reason: '账号安全' }, 403)
    await root.api('/admin/ops/users/' + target + '/revoke', { reason: '岗位变更' }, 403)
    await action('disable')
    await member.api('/me', undefined, 401)
    await other.api('/me', undefined, 401)
    await member.api('/auth/login', user, 401)
    await action('enable')
    await other.api('/me', undefined, 401)
    assert.ok((await read('SELECT revoked FROM agent_grants WHERE id=$1', record.id)).revoked)
    assert.ok((await read('SELECT revoked FROM invites WHERE issuer=$1', uid)).revoked)
    await member.api('/auth/login', user)
    await action('grant')
    await member.api('/me', undefined, 401)
    await member.api('/auth/login', user)
    assert.equal((await member.api('/me')).admin, true)
  })
  await t.test(
    'concurrent administrative changes preserve the last usable account across both entry points',
    async () => {
      process.env.NODE_ENV = 'production'
      const results = await Promise.allSettled([
        manageLocally(f.db, target, 'revoke'),
        manageLocally(f.db, uid, 'revoke'),
      ])
      assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1)
      const [still] = (await query('SELECT id FROM users WHERE admin AND NOT disabled')).rows
      assert.ok(still)
      await assert.rejects(manageLocally(f.db, still.id, 'revoke'), /至少保留/)
      const unusable = await read(
        "INSERT INTO users(name,admin,password) VALUES('损坏的旧账号',true,'$argon2id$invalid') RETURNING id",
      )
      await query('INSERT INTO user_security(uid) VALUES($1)', unusable.id)
      await assert.rejects(manageLocally(f.db, still.id, 'revoke'), /至少保留/)
      await query('DELETE FROM users WHERE id=$1', unusable.id)
      if (still.id !== target) await manageLocally(f.db, target, 'grant')
      else await manageLocally(f.db, uid, 'grant')
      await manageLocally(f.db, uid, 'revoke')
      await root.api('/auth/login', admin)
      await member.api('/auth/login', user)
    },
  )
  await t.test('an active administrator can use a password alone in every environment', async () => {
    delete process.env.ORBIT_MFA_KEY
    for (const environment of ['test', 'production']) {
      process.env.NODE_ENV = environment
      assert.equal((await root.api('/me')).admin, true)
      await root.api('/auth/logout', {})
      assert.equal((await root.api('/auth/login', admin)).ok, true)
      assert.ok(root.has('orbit') && !root.has('orbit_setup'))
      const security = await root.api('/account/security')
      assert.ok(!security.required && !security.available && !security.mfa)
      await root.api('/account/heartbeat', {})
      assert.equal((await root.api('/admin/ops/users/' + target)).online, true)
      assert.equal((await root.api('/admin/ops/users?role=admin&online=1')).total, 1)
      assert.equal((await root.api('/admin/ops/overview')).users.online, 1)
    }
  })
  await t.test(
    'voluntary MFA requires a recent session, prevents replay and separates recovery materials',
    async () => {
      process.env.ORBIT_MFA_KEY = randomBytes(32).toString('base64')
      process.env.NODE_ENV = 'production'
      assert.equal((await root.api('/auth/login', admin)).ok, true)
      await query("UPDATE sessions SET reauthenticated=now()-interval '6 minutes' WHERE uid=$1", target)
      await root.api('/auth/mfa/start', {}, 428)
      await root.api('/account/reauth', { password: admin.password })
      const enrolled = await root.api('/auth/mfa/start', {})
      const app = new TOTP({ secret: enrolled.secret })
      const valid = app.generate()
      const invalid = String((Number(valid) + 123) % 1000000).padStart(6, '0')
      await root.api('/auth/mfa/confirm', { factor: invalid }, 403)
      const { codes } = await root.api('/auth/mfa/confirm', { factor: valid })
      assert.equal(codes.length, 8)
      sensitive.push(enrolled.secret, ...codes, process.env.ORBIT_MFA_KEY)
      const s = await read('SELECT mfa_secret FROM user_security WHERE uid=$1', target)
      assert.ok(!s.mfa_secret.includes(enrolled.secret))
      await root.api('/me', undefined, 401)
      assert.equal((await root.api('/auth/login', admin)).step, 'factor')
      await root.api('/auth/mfa/start', {}, 401)
      await root.api('/me', undefined, 401)
      await root.api('/auth/logout', {})
      assert.equal((await root.api('/auth/step')).step, null)
      assert.equal((await root.api('/auth/login', admin)).step, 'factor')
      await root.api('/auth/factor', { factor: valid }, 403)
      await root.api('/auth/factor', { factor: codes[0] })
      assert.ok((await root.api('/me')).admin)
      const backup = browser(f)
      await backup.api('/auth/login', admin)
      await backup.api('/auth/factor', { factor: codes[0] }, 403)
      await backup.api('/auth/factor', { factor: codes[1] })
      await backup.api('/account/reauth', { password: admin.password }, 403)
      const { code } = await root.api('/account/recovery', {})
      await backup.api('/account/reauth', { password: admin.password, factor: code }, 403)
      const { codes: renewed } = await root.api('/account/backups', {
        password: admin.password,
        factor: codes[2],
      })
      sensitive.push(...renewed, code)
      await backup.api('/account/reauth', { password: admin.password, factor: codes[3] }, 403)
      await root.api('/account/password', {
        password: admin.password,
        newPassword: user.password,
        factor: renewed[0],
      })
      await backup.api('/me', undefined, 401)
      admin.password = user.password
      assert.equal((await root.api('/auth/login', admin)).step, 'factor')
      await root.api('/auth/factor', { factor: renewed[1] })
      assert.equal((await root.api('/account/security')).backupRemaining, 6)
      process.env.NODE_ENV = 'test'
      assert.equal((await backup.api('/auth/login', admin)).step, 'factor')
      await backup.api('/admin', undefined, 401)
    },
  )
  await t.test(
    'local MFA reset revokes challenges, sessions and backups without requiring re-enrollment',
    async () => {
      const pending = browser(f)
      assert.equal((await pending.api('/auth/login', admin)).step, 'factor')
      await manageLocally(f.db, target, 'reset-mfa')
      await root.api('/me', undefined, 401)
      assert.equal((await pending.api('/auth/step')).step, null)
      for (const environment of ['production', 'test']) {
        process.env.NODE_ENV = environment
        assert.equal((await root.api('/auth/login', admin)).ok, true)
        const security = await root.api('/account/security')
        assert.ok(security.available && !security.mfa && !security.required)
        assert.equal(security.backupRemaining, 0)
        assert.equal((await root.api('/me')).admin, true)
      }
    },
  )
  await t.test('login cooldown applies to one account across browsers', async () => {
    const account = { name: 'cooldown', password: randomUUID() }
    await other.api('/auth/register', account)
    for (let i = 0; i < 10; i++)
      await browser(f).api('/auth/login', { ...account, password: randomUUID() }, 401)
    await browser(f).api('/auth/login', account, 429)
    await browser(f).api('/auth/login', user)
  })
  await t.test('audit and process output cannot expose any test credential', async () => {
    const { rows } = await query('SELECT * FROM platform_audit')
    const serialized = JSON.stringify(rows)
    assert.ok(rows.some((r) => r.result === '拒绝') && rows.some((r) => r.result === '成功'))
    assert.ok(sensitive.every((secret) => !serialized.includes(secret)))
    const cmd = spawnSync(process.execPath, ['apps/api/src/adminPassword.ts', randomUUID()], {
      encoding: 'utf8',
    })
    assert.equal(cmd.status, 1)
    assert.ok(cmd.stderr.includes('不支持') || cmd.stderr.includes('仅支持'))
  })
})
