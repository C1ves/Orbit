import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID as key } from 'node:crypto'
import { fixture } from './fixture.mjs'
import { hashPassword } from '../apps/api/src/password.ts'
import { digest } from '../apps/api/src/db.ts'
import { checkSpace } from '../apps/api/src/files/catalog.ts'
import { GiB } from '@orbit/contracts'

test('operations: metadata boundaries, distinct activity and scoped interventions', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'orbit-ops-'))
  process.env.ORBIT_UPLOADS = directory
  process.env.PI_MODE = 'off'
  process.env.NODE_ENV = 'test'
  const secret = key()
  process.env.ORBIT_ADMIN_PASSWORD_HASH = await hashPassword(secret)
  const f = await fixture()
  t.after(async () => {
    await f.cleanup()
    await rm(directory, { force: true, recursive: true })
  })
  const query = (sql, ...args) => f.db.query(sql, args)
  const one = async (sql, ...args) => (await query(sql, ...args)).rows[0]
  const hidden = [secret, process.env.ORBIT_ADMIN_PASSWORD_HASH]
  function client() {
    let cookie = ''
    return async (path, data, status = 200) => {
      const form = data instanceof FormData
      const r = await fetch(f.address + '/api' + path, {
        method: data ? 'POST' : 'GET',
        headers: {
          origin: f.address,
          'x-orbit': '1',
          cookie,
          ...(data && !form ? { 'content-type': 'application/json' } : {}),
        },
        body: form ? data : data ? JSON.stringify(data) : undefined,
      })
      cookie = r.headers.getSetCookie()[0]?.split(';')[0] || cookie
      assert.equal(r.status, status, path + ' unexpected status')
      const payload = await r.text()
      if (path.startsWith('/admin'))
        assert.ok(
          hidden.every((value) => !payload.includes(value)),
          'sensitive content must never reach operations',
        )
      return JSON.parse(payload)
    }
  }
  const admin = client(),
    owner = client(),
    peer = client(),
    tab = client()
  const ops = (path, body, status) => admin('/admin/ops/' + path, body, status)
  await admin('/auth/login', { name: 'admin', password: secret })
  const a = { name: 'renchuan', password: key() },
    b = { name: 'tingting', password: key() }
  await owner('/auth/register', a)
  await peer('/auth/register', b)
  await tab('/auth/login', b)
  const uid = (await peer('/me')).user.id,
    aid = (await owner('/me')).user.id
  const p = (await owner('/projects', { name: '运营测试甲' })).id
  const isolated = (await peer('/projects', { name: '运营测试乙' })).id
  await query('INSERT INTO project_members(project,uid) VALUES($1,$2)', p, uid)
  const root = '/projects/' + p
  const privateName = key() + '.md',
    content = key(),
    privateTask = key()
  hidden.push(a.password, b.password, privateName, content, privateTask)
  await owner(root + '/tasks', {
    key: key(),
    title: privateTask,
    assignee: null,
    description: content,
    acceptance: content,
    due: null,
  })
  await query("UPDATE tasks SET state='done' WHERE project=$1", p)
  await query('INSERT INTO tasks(project,num,title,deleted) VALUES($1,99,$2,now())', p, privateTask)
  await t.test(
    'platform access does not create membership; online, day and range are distinct',
    async () => {
      await admin(root + '/board', undefined, 404)
      for (const url of [
        'overview',
        'projects',
        'projects/' + p,
        'users',
        'users/' + uid,
        'agents',
        'agents/1',
      ])
        await peer('/admin/ops/' + url, undefined, 403)
      await peer('/admin/audit', undefined, 403)
      await query('DELETE FROM user_days WHERE uid=$1', uid)
      for (const account of [peer, tab]) {
        await account('/account/heartbeat', {})
        await account('/account/heartbeat', {})
      }
      const head = await ops('overview?range=today')
      assert.equal(head.users.online, 1)
      assert.equal(head.users.registered, 2)
      assert.equal(head.users.reserved, 1)
      assert.equal(head.users.today, 2)
      assert.equal(head.trend.length, 1)
      assert.equal(head.projects.total, 2)
      assert.equal(head.collaboration.tasks, 1)
      assert.equal(head.collaboration.done, 1)
      assert.equal(head.timezone, 'Asia/Shanghai')
      await peer('/account/activity', {})
      await tab('/account/activity', {})
      assert.equal((await ops('overview?range=30d')).users.today, 3)
      assert.equal((await ops('users?online=1')).total, 1)
      assert.equal((await ops('users?role=registered')).total, 2)
      assert.equal((await ops('users?role=reserved')).total, 1)
      assert.equal((await ops('users?role=member&size=1&page=2')).rows.length, 1)
      const beyond = await ops('users?role=member&size=1&page=3')
      assert.equal(beyond.total, 2)
      assert.equal(beyond.rows.length, 0)
      await query("UPDATE sessions SET last_seen=now()-interval '91 seconds' WHERE uid=$1", uid)
      assert.equal((await ops('users?online=1')).total, 0)
      const user = await ops('users/' + uid)
      assert.deepEqual([user.created, user.owned, user.joined], [1, 1, 2])
      assert.equal(user.projects.length, 2)
      assert.ok(user.registered && user.lastLogin)
      await ops('projects?page=0', undefined, 400)
      await ops('users?size=101', undefined, 400)
      await ops('users?day=9999-01-01', undefined, 400)
    },
  )
  await t.test(
    'file count is logical; restored storage is unique across current, history and trash',
    async () => {
      async function upload(name, value, options = {}) {
        const form = new FormData()
        form.append('file', new Blob([value]), name)
        return owner(root + '/files/upload?' + new URLSearchParams({ key: key(), ...options }), form)
      }
      const first = await upload(privateName, content)
      const second = await upload(privateName, '新的内容', {
        mode: 'update',
        target: first.id,
        base: first.version,
      })
      const other = await upload('另一个文件.md', 'other')
      await owner(root + '/files/' + first.id + '/versions', {
        key: key(),
        base: second.version,
        version: first.version,
      })
      await owner(root + '/files/batch', { key: key(), action: 'trash', ids: [other.id] })
      const current = Buffer.byteLength(content),
        history = Buffer.byteLength('新的内容')
      const overview = await ops('overview?range=7d')
      assert.deepEqual(overview.storage, {
        files: 1,
        current,
        history,
        trash: 5,
        bytes: current + history + 5,
      })
      assert.equal(overview.trend.length, 7)
      assert.equal(overview.trend.at(-1).bytes, overview.storage.bytes)
      assert.equal(overview.trend[0].bytes, null)
      const detail = await ops('projects/' + p)
      assert.deepEqual(detail.storage, overview.storage)
      assert.equal(detail.owner, aid)
      assert.equal(detail.ownerUnavailable, false)
      assert.equal(detail.creator, aid)
      assert.equal(detail.pending, null)
      assert.deepEqual(
        detail.candidates.map((v) => v.id),
        [uid],
      )
      assert.equal(detail.members, 2)
      assert.deepEqual([detail.tasks, detail.done, detail.files], [1, 1, 1])
      assert.equal((await ops('projects?metric=files&sort=bytes')).rows[0].id, p)
      assert.equal((await ops('projects?owner=' + aid)).total, 1)
      assert.equal((await ops('users?q=' + encodeURIComponent(a.name))).rows[0].id, aid)
      assert.equal((await ops('projects?q=' + encodeURIComponent(a.name))).rows[0].id, p)
    },
  )
  await t.test(
    'the platform can raise one project limit and reject stale or smaller changes',
    async () => {
      const base = 'projects/' + p
      const path = base + '/storage'
      const current = await ops(base)
      assert.equal(current.quota, 5 * GiB)
      const stats = await owner(root + '/activity')
      for (const key of ['current', 'history', 'trash', 'bytes', 'files'])
        assert.equal(stats[key], current.storage[key])
      assert.equal(stats.quota, current.quota)
      const data = { expectedQuota: current.quota, limitGB: 8 }
      await owner('/admin/ops/' + path, data, 403)
      await peer('/admin/ops/' + path, data, 403)
      await ops(path, { ...data, limitGB: 4 }, 400)
      await ops(path, { ...data, limitGB: 6.1 }, 400)
      const remaining = current.quota - current.bytes
      // Avoid hitting the single-file limit while probing the project quota.
      await owner(root + '/upload-limit', { expectedMiB: null, limitMiB: current.quota / 1024 ** 2 })
      await checkSpace(f.db, p, remaining)
      await assert.rejects(checkSpace(f.db, p, remaining + 1), { statusCode: 413 })
      assert.equal((await ops(path, data)).quota, 8 * GiB)
      await ops(path, { ...data, limitGB: 12 }, 409)
      await checkSpace(f.db, p, remaining + 1)
      assert.equal((await owner(root + '/activity')).quota, 8 * GiB)
      assert.equal((await ops(base)).quota, 8 * GiB)
      assert.equal((await ops('projects/' + isolated)).quota, 5 * GiB)
      const entry = await one(
        "SELECT details FROM platform_audit WHERE action='扩容项目存储' AND result='成功' AND target=$1",
        p,
      )
      assert.deepEqual(entry.details, { project: p, previousQuota: 5 * GiB, quota: 8 * GiB })
    },
  )
  await t.test(
    'calendar boundaries and autosave consolidation agree across cards and lists',
    async () => {
      const { yesterday } = await one(
        "SELECT ((now() AT TIME ZONE 'Asia/Shanghai')::date-1)::text AS yesterday",
      )
      await query('DELETE FROM project_events')
      await query('INSERT INTO user_days(uid,day) VALUES($1,$2) ON CONFLICT DO NOTHING', uid, yesterday)
      await query(
        `INSERT INTO project_events(project,source,action,resource,actor,created)
      SELECT $1,'web','doc.edit',12,$2,($3::date+time '23:59:58') AT TIME ZONE 'Asia/Shanghai' FROM generate_series(1,5)`,
        isolated,
        uid,
        yesterday,
      )
      await query(
        "INSERT INTO project_events(project,source,action,actor) VALUES($1,'agent','task.add',$2),($1,'pi','doc.create',$2)",
        p,
        aid,
      )
      const today = await ops('overview?range=today')
      assert.equal(today.projects.active, 1)
      const week = await ops('overview?range=7d')
      assert.equal(week.projects.active, 2)
      assert.deepEqual(
        [week.collaboration.web, week.collaboration.agent, week.collaboration.pi],
        [1, 1, 1],
      )
      const rows = await ops('projects?day=' + yesterday)
      assert.equal(rows.total, 1)
      assert.equal(rows.rows[0].id, isolated)
      assert.equal((await ops('users?day=' + yesterday)).rows[0].id, uid)
      assert.equal((await ops('projects?status=active&range=today')).total, 1)
      assert.equal((await ops('projects?metric=tasks')).total, 1)
    },
  )
  await t.test(
    'pending disk cleanup is counted separately without returning internal paths',
    async () => {
      const before = await ops('overview')
      const id = key()
      hidden.push(id)
      await writeFile(join(directory, id), Buffer.alloc(17))
      await query('INSERT INTO file_cleanup(storage) VALUES($1)', id)
      const after = await ops('overview')
      assert.deepEqual(after.storage, { ...before.storage, pendingBytes: 17, pendingObjects: 1 })
      assert.equal(after.trend.at(-1).bytes, before.trend.at(-1).bytes)
    },
  )
  await t.test(
    'revoke one delegation without affecting another, its principal or project peers',
    async () => {
      async function grant(project, user) {
        const token = digest(key()),
          hint = key()
        hidden.push(token, hint)
        return (
          await one(
            `INSERT INTO agent_grants(project,uid,name,preset,scopes,owner_scope,fingerprint,hint,expires)
        VALUES($1,$2,'校对助手','read','{}',false,$3,$4,now()+interval '1 day') RETURNING id`,
            project,
            user,
            token,
            hint,
          )
        ).id
      }
      const first = await grant(p, uid),
        second = await grant(isolated, uid),
        third = await grant(p, aid)
      for (const [agent, status] of [
        [first, 200],
        [first, 409],
        [second, 200],
      ])
        await query(
          "INSERT INTO agent_requests(request_id,agent,operation,status,duration,code) VALUES($1,$2,'taskStatus',$3,50,$4)",
          key(),
          agent,
          status,
          status === 409 ? 'CONFLICT' : null,
        )
      const card = (await ops('overview')).agents
      assert.deepEqual([card.active, card.requests, card.failed, card.duration], [3, 3, 1, 50])
      assert.equal(card.errors[0].agent, first)
      assert.equal((await ops('agents?failed=1&project=' + p + '&uid=' + uid)).total, 1)
      assert.equal((await ops('agents?agent=' + first)).rows[0].requests, 2)
      assert.equal((await ops('agents/' + first)).errors.length, 1)
      assert.equal((await ops('users/' + uid)).grants, 2)
      const path = 'agents/' + first + '/revoke'
      await peer('/admin/ops/' + path, { reason: '账号安全' }, 403)
      await ops(path, { reason: '账号安全' + privateTask })
      await ops(path, { reason: '账号安全' }, 409)
      assert.equal((await ops('agents/' + first)).status, 'revoked')
      for (const id of [second, third]) assert.equal((await ops('agents/' + id)).status, 'active')
      assert.equal((await ops('agents?status=active')).total, 2)
      await peer('/me')
      await tab('/me')
      await owner('/me')
      const records = await admin('/admin/audit?range=today&q=' + encodeURIComponent('撤销 Agent'))
      assert.ok(
        records.rows.some((r) => r.target === first && r.result === '成功' && r.reason === '账号安全'),
      )
      assert.ok(records.rows.some((r) => r.result === '拒绝'))
      assert.ok(records.rows.every((r) => r.requestId))
    },
  )
})
