import assert from 'node:assert/strict'
import { randomUUID as key } from 'node:crypto'
import { mkdir, mkdtemp, readdir, rm, rmdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { publicPath, roomIdentity } from '@orbit/contracts'
import { server } from '../apps/api/src/server.ts'
import { client } from './agent-client.mjs'
import { fixture } from './fixture.mjs'
import { login, room } from './pi-session.mjs'
import { configure, intercept } from './upstream.mjs'

test('owner-controlled project trash and permanent deletion', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'orbit-project-trash-'))
  process.env.ORBIT_UPLOADS = dir
  process.env.PI_MODE = 'off'
  const f = await fixture()
  t.after(async () => {
    await f.cleanup()
    await rm(dir, { recursive: true, force: true })
  })
  const query = (sql, ...args) => f.db.query(sql, args)
  const first = async (...args) => (await query(...args)).rows[0]
  const [owner, manager, member, platform] = await Promise.all(
    ['owner', 'manager', 'member', 'platform'].map(async (name) => {
      const password = key()
      const api = await login(f, { name, password }, 'register')
      return Object.assign(api, { password, id: (await api('/me')).user.id })
    }),
  )
  await query('UPDATE users SET admin=true WHERE id=$1', platform.id)
  const name = '春季上线 ' + key()
  const { id: p } = await owner('/projects', { name })
  const other = (await owner('/projects', { name: '独立项目' })).id
  const base = '/projects/' + p
  const bin = '/project-trash/' + p
  const ops = '/admin/ops/'
  const invite = await owner(base + '/invites', {})
  for (const api of [member, manager]) await api('/projects/join', { code: invite.code })
  await owner(base + '/members/' + manager.id + '/role', { role: 'admin', version: 1 }, 200, 'PATCH')
  const handover = await owner(base + '/transfer', { version: 1, candidate: manager.id })
  const { grant, token } = await member(base + '/agents', { name: '交付端', preset: 'work' })
  const agent = client(f, token)
  await agent.init()
  const task = await agent('/tasks', { title: '上线前检查' })
  await member(base + '/tasks/' + task.id + '/comments', { key: key(), body: '准备中' })
  const folder = await owner(base + '/files/folders', { key: key(), name: '归档' })
  const upload = async (project, content, options = {}) => {
    const body = new FormData()
    body.set('file', new Blob([content]), '测试数据.bin')
    const url =
      '/api/projects/' + project + '/files/upload?' + new URLSearchParams({ key: key(), ...options })
    const response = await fetch(f.address + url, {
      method: 'POST',
      headers: { 'x-orbit': '1', cookie: owner.cookie, origin: f.address },
      body,
    })
    assert.equal(response.status, 200)
    return response.json()
  }
  const original = await upload(p, 'first', { parent: folder.id, task: task.id })
  const revised = await upload(p, 'second', {
    mode: 'update',
    target: original.id,
    base: original.version,
  })
  const file = base + '/files/' + original.id
  await owner(file + '/versions', { base: revised.version, version: original.version, key: key() })
  const unrelated = await upload(other, 'unrelated')
  const before = await member(base + '/sync')
  const doc = before.board.resources.find((r) => r.kind === 'doc')
  const scope = roomIdentity(member.id, before.board.project)
  // Exercise real foreign keys without contacting an upstream service.
  const connection = await first(
    "INSERT INTO ai_connections(project,name,chat,messages,secret,enabled) VALUES($1,'local','','',$2,false) RETURNING id",
    p,
    key(),
  )
  const model = await first(
    "INSERT INTO ai_models(project,connection,name,upstream,protocol,enabled) VALUES($1,$2,'local','local','openai-completions',false) RETURNING id",
    p,
    connection.id,
  )
  await query('UPDATE project_pi SET "defaultModel"=$2 WHERE project=$1', p, model.id)
  const call = await first(
    "INSERT INTO ai_calls(uid,model,mode,skill,project,result) VALUES($1,$2,'live','test',$3,'成功') RETURNING id",
    member.id,
    model.id,
    p,
  )
  await query(
    "INSERT INTO pi_receivers(project,uid,receiver,scope) VALUES($1,$2,'local','project')",
    p,
    member.id,
  )
  const thread = await first(
    "INSERT INTO conversations(project,uid,title) VALUES($1,$2,'工作记录') RETURNING id",
    p,
    member.id,
  )
  const message = await first(
    "INSERT INTO chat_messages(thread,role,body,receiver) VALUES($1,'assistant','草稿','local') RETURNING id",
    thread.id,
  )
  await query(
    "INSERT INTO chat_outputs(message,key,revision,title,resource) VALUES($1,'document',1,'计划',$2)",
    message.id,
    doc.id,
  )
  const note = await first(
    "INSERT INTO document_notes(resource,author,start_key,end_key,quote,body) VALUES($1,$2,'a','b','摘录','批注') RETURNING id",
    doc.id,
    member.id,
  )
  await query("INSERT INTO document_replies(thread,author,body) VALUES($1,$2,'回复')", note.id, owner.id)
  const ref = await first(
    'INSERT INTO task_links(project,resource,source,task) VALUES($1,$2,$3,$4) RETURNING ref_id',
    p,
    doc.id,
    key(),
    task.id,
  )
  await query('INSERT INTO document_anchor_log(ref_id,source) VALUES($1,$2)', ref.ref_id, key())
  const url =
    '/links/resolve?path=' +
    encodeURIComponent(publicPath('/' + p + '/board', { project: before.board.project.publicId }))
  assert.equal((await member(url)).ids.project, p)
  const trash = (api, status = 200, version = 1) => api(base + '/trash', { name, version }, status)
  const restore = (api, status = 200, version = 2) => api(bin + '/restore', { version }, status)
  const purge = (api, status = 200, version = 2) => api(bin + '/purge', { name, version }, status)
  const expire = () => query('UPDATE sessions SET reauthenticated=NULL WHERE uid=$1', owner.id)
  const verify = () => owner('/account/reauth', { password: owner.password })
  const stream = async (api) => {
    const response = await fetch(f.address + '/api' + base + '/events', {
      headers: { cookie: api.cookie },
      signal: AbortSignal.timeout(6000),
    })
    assert.equal(response.status, 200)
    return response
  }
  await t.test('role, name, project state, session binding and recent authentication', async () => {
    await trash(manager, 403)
    await trash(member, 403)
    await trash(platform, 404)
    await purge(owner, 404)
    await restore(owner, 404)
    await owner(base + '/trash', { version: 1 }, 400)
    await owner(base + '/trash', { version: 1, name: '另一项目' }, 400)
    await trash(owner, 409, 2)
    const switched = await f.inject({
      url: '/api' + base + '/trash',
      method: 'POST',
      headers: {
        origin: f.address,
        'x-orbit': '1',
        'x-orbit-user': String(manager.id),
        cookie: owner.cookie,
      },
      payload: { name, version: 1 },
    })
    assert.equal(switched.statusCode, 401)
    await expire()
    await trash(owner, 428)
    await verify()
    assert.deepEqual(await owner('/project-trash'), { items: [] })
    assert.equal((await member(base + '/board')).transfer.id, handover.id)
  })
  await t.test('flushes acknowledged Yjs edits and closes read and write streams', async () => {
    const readers = await Promise.all([stream(owner), stream(manager), stream(member)])
    let closed = false
    f.app.server.once('upgrade', (_req, socket) =>
      socket.once('close', () => {
        closed = true
      }),
    )
    const editor = await room(f, member, p, doc.id)
    try {
      editor.doc.getText('source').insert(0, '同步后删除')
      await editor.sync()
      assert.deepEqual(await trash(owner), { id: p, version: 2 })
      for (const response of readers) assert.match(await response.text(), /"changed":true/)
      for (let i = 0; i < 100 && !closed; i++) await delay(15)
      assert.equal(closed, true)
    } finally {
      await editor.close()
    }
  })
  await t.test(
    'only the owner can see minimal trash metadata, all content routes are unavailable',
    async () => {
      const [item] = (await owner('/project-trash')).items
      assert.ok(Date.parse(item.deletedAt))
      assert.deepEqual(item, {
        id: p,
        publicId: before.board.project.publicId,
        name,
        members: 3,
        archived: null,
        version: 2,
        deletedAt: item.deletedAt,
      })
      for (const api of [owner, member, manager, platform]) {
        assert.equal(
          (await api('/me')).projects.some((x) => x.id === p),
          false,
        )
        if (api !== owner) {
          assert.deepEqual(await api('/project-trash'), { items: [] })
          await restore(api, 404)
          await purge(api, 404)
        }
        await api(url, null, 404)
        for (const path of [
          '/board',
          '/sync',
          '/activity',
          '/members',
          '/files',
          '/agents',
          '/invites',
          '/assistant',
          '/tasks/' + task.id,
          '/resources/' + doc.id + '/snapshot',
          '/resources/' + doc.id + '/versions',
          '/files/' + original.id + '/content',
        ])
          await api(base + path, null, 404)
        await api(base + '/tasks', { key: key(), title: '旧请求' }, 404)
      }
      await member('/profiles/' + manager.id, null, 404)
      assert.deepEqual((await member('/profiles/' + member.id)).projects, [])
      await member(base + '/assistant/threads/' + thread.id, null, 404)
      assert.equal((await query('SELECT * FROM pi_receivers WHERE project=$1', p)).rowCount, 0)
      await member('/projects/join/preview', { code: invite.code }, 400)
      await agent('/api/v1/me', null, 401)
      await owner(base + '/restore', { version: 2 }, 404)
      await manager(base + '/accept', { version: 2, transfer: handover.id }, 404)
      await trash(owner, 404, 2)
      await restore(owner, 409, 1)
      await purge(owner, 409, 1)
      await owner(bin + '/purge', { name: '另一项目', version: 2 }, 400)
    },
  )
  await t.test(
    'operations hide projects and grants, retained physical bytes count as trash',
    async () => {
      const stats = await platform(ops + 'overview')
      assert.equal(stats.projects.total, 1)
      assert.equal(stats.collaboration.tasks, 0)
      assert.equal(stats.storage.files, 1)
      assert.equal(stats.storage.current, 9)
      assert.equal(stats.storage.history, 0)
      assert.equal(stats.storage.trash, 11)
      assert.equal((await platform(ops + 'projects')).total, 1)
      assert.equal((await platform(ops + 'agents')).total, 0)
      assert.equal((await platform('/admin')).configuredProjects, 0)
      assert.equal((await platform('/admin/calls?project=' + p)).total, 0)
      assert.equal((await platform('/admin/calls')).rows[0].project, null)
      await platform(ops + 'agents/' + grant.id, null, 404)
      await platform(ops + 'projects/' + p, null, 404)
      await platform(ops + 'projects/' + p + '/archive', { version: 2, reason: '例行平台处置' }, 404)
      await platform(ops + 'projects/' + p + '/storage', { expectedQuota: 1, limitGB: 12 }, 404)
      const user = await platform(ops + 'users/' + owner.id)
      assert.equal(user.joined, 1)
      assert.equal(user.owned, 1)
      assert.equal(user.created, 1)
      assert.deepEqual(
        user.projects.map((x) => x.id),
        [other],
      )
      assert.equal((await readdir(dir)).length, 3)
    },
  )
  await t.test(
    'restart keeps trash, restoration preserves roles and content with new access epochs',
    async () => {
      await f.restart()
      assert.equal((await owner('/project-trash')).items[0].id, p)
      await expire()
      await restore(owner, 428)
      await verify()
      assert.deepEqual(await restore(owner), { id: p, version: 3 })
      assert.deepEqual(await owner('/project-trash'), { items: [] })
      const copy = await member(base + '/sync?cursor=' + before.cursor)
      assert.ok(copy.board)
      assert.equal(copy.board.transfer, null)
      assert.equal(copy.board.project.epoch, 2)
      assert.equal(copy.board.project.access_epoch, 2)
      assert.equal((await manager(base + '/board')).project.role, 'admin')
      assert.equal((await member(base + '/assistant/threads/' + thread.id)).items[0].body, '草稿')
      assert.equal((await platform('/admin')).configuredProjects, 1)
      assert.equal((await platform('/admin/calls?project=' + p)).total, 1)
      assert.equal((await query('SELECT * FROM pi_receivers WHERE project=$1', p)).rowCount, 0)
      assert.equal((await member(url)).ids.project, p)
      const editor = await room(f, member, p, doc.id)
      try {
        assert.equal(editor.doc.getText('source').toString(), '同步后删除')
      } finally {
        await editor.close()
      }
      const stale = await f.inject({
        url: '/api' + base + '/tasks',
        method: 'POST',
        payload: { title: '旧队列', key: key() },
        headers: {
          'x-orbit': '1',
          'x-orbit-membership': scope,
          origin: f.address,
          cookie: member.cookie,
        },
      })
      assert.equal(stale.statusCode, 409)
      assert.equal((await member(base + '/board')).tasks.length, 1)
      await agent('/api/v1/me', null, 401)
      await member(base + '/agents/' + grant.id + '/rotate', { days: 30 }, 409)
      await platform('/projects/join', { code: invite.code }, 400)
      assert.equal((await member(base + '/agents')).grants[0].revoked !== null, true)
      const download = await fetch(f.address + '/api' + file + '/content?mode=download', {
        headers: { cookie: member.cookie },
      })
      assert.equal(await download.text(), 'first')
      assert.equal((await platform(ops + 'overview')).storage.trash, 0)
    },
  )
  await t.test('independent archive state survives trash and restore', async () => {
    await owner(base + '/archive', { version: 3 })
    await trash(owner, 200, 4)
    assert.ok((await owner('/project-trash')).items[0].archived)
    await restore(owner, 200, 5)
    assert.ok((await member(base + '/board')).project.archived)
    await member(base + '/tasks', { key: key(), title: '只读' }, 409)
    await trash(owner, 200, 6)
  })
  await t.test('failed purge rolls back related data and physical cleanup', async () => {
    await expire()
    await purge(owner, 428, 7)
    await verify()
    await query('CREATE TABLE retain_for_test(project int REFERENCES projects)')
    await query('INSERT INTO retain_for_test VALUES ($1)', p)
    await purge(owner, 409, 7)
    assert.equal((await readdir(dir)).length, 3)
    assert.equal((await query('SELECT * FROM file_cleanup')).rowCount, 0)
    assert.equal((await query('SELECT * FROM tasks WHERE project=$1', p)).rowCount, 1)
    await query('DELETE FROM retain_for_test WHERE project=$1', p)
  })
  await t.test('purge is final, scoped and atomic with redacted audit history', async () => {
    assert.deepEqual(await purge(owner, 200, 7), { id: p })
    await restore(owner, 404, 7)
    await purge(owner, 404, 7)
    assert.deepEqual(await owner('/project-trash'), { items: [] })
    assert.equal(await first('SELECT id FROM projects WHERE id=$1', p), undefined)
    for (const table of [
      'project_members',
      'tasks',
      'resources',
      'project_files',
      'desktop_changes',
      'invites',
      'storage_days',
      'project_events',
      'agent_grants',
      'agent_operations',
      'operation_keys',
      'project_pi',
      'conversations',
      'ai_models',
      'ai_connections',
    ]) {
      assert.equal(
        (await query('SELECT project FROM ' + table + ' WHERE project=$1', p)).rowCount,
        0,
        table,
      )
    }
    assert.equal((await query('SELECT * FROM chat_messages WHERE id=$1', message.id)).rowCount, 0)
    assert.equal((await query('SELECT * FROM chat_outputs WHERE message=$1', message.id)).rowCount, 0)
    assert.equal((await query('SELECT * FROM document_versions WHERE resource=$1', doc.id)).rowCount, 0)
    assert.equal(
      (await query('SELECT * FROM document_anchor_log WHERE ref_id=$1', ref.ref_id)).rowCount,
      0,
    )
    assert.deepEqual(await first('SELECT project,model,result FROM ai_calls WHERE id=$1', call.id), {
      project: null,
      model: null,
      result: '成功',
    })
    assert.equal((await query('SELECT * FROM file_cleanup')).rowCount, 0)
    assert.equal((await readdir(dir)).length, 1)
    const survivor = await fetch(
      f.address + '/api/projects/' + other + '/files/' + unrelated.id + '/content',
      { headers: { cookie: owner.cookie } },
    )
    assert.equal(await survivor.text(), 'unrelated')
    const audit = await platform('/admin/audit?project=' + p)
    assert.equal(
      audit.rows.some((e) => e.result === '成功' && e.action === '永久删除项目'),
      true,
    )
    assert.ok(!JSON.stringify(audit).includes(name))
    assert.ok(await first('SELECT id FROM agent_requests WHERE agent IS NULL AND status=200'))
  })
  await t.test(
    'an already authorized write waiting for a lock cannot cross deletion and restoration',
    async () => {
      const root = '/projects/' + other
      await member('/projects/join', { code: (await owner(root + '/invites', {})).code })
      const old = roomIdentity(member.id, (await member(root + '/board')).project)
      const locker = await f.db.connect()
      let pending
      try {
        await locker.query('BEGIN')
        await locker.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [member.id])
        const {
          rows: [{ pid }],
        } = await locker.query('SELECT pg_backend_pid() AS pid')
        pending = f
          .inject({
            method: 'POST',
            url: '/api' + root + '/tasks',
            payload: { title: '待同步', key: key() },
            headers: {
              'x-orbit': '1',
              'x-orbit-membership': old,
              origin: f.address,
              cookie: member.cookie,
            },
          })
          .then((response) => response.statusCode)
        const waiting = async () =>
          !!(await first(
            'SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND $1=ANY(pg_blocking_pids(pid))',
            pid,
          ))
        for (let i = 0; i < 100 && !(await waiting()); i++) await delay(10)
        assert.ok(await waiting())
        await owner(root + '/trash', { name: '独立项目', version: 1 })
        await owner('/project-trash/' + other + '/restore', { version: 2 })
      } finally {
        await locker.query('ROLLBACK')
        locker.release()
      }
      assert.equal(await pending, 409)
      assert.equal((await member(root + '/board')).tasks.length, 0)
    },
  )
  await t.test(
    'another API instance closes active Pi generation and event readers on commit',
    async () => {
      const title = '接收方确认'
      const { id } = await owner('/projects', { name: title })
      const root = '/projects/' + id
      await member('/projects/join', { code: (await owner(root + '/invites', {})).code })
      const peer = await server(f.db, [f.address])
      const stub = intercept()
      const opened = Promise.withResolvers()
      const stopped = Promise.withResolvers()
      const deadline = AbortSignal.timeout(5000)
      const timeout = new Promise((resolve) =>
        deadline.addEventListener('abort', () => resolve(false), { once: true }),
      )
      try {
        await peer.ready()
        const model = await configure(f.db, id)
        stub.respond(async ({ signal }) => {
          opened.resolve(true)
          signal.addEventListener('abort', () => stopped.resolve(true), { once: true })
          await Promise.race([stopped.promise, timeout])
          return { text: '已关闭，不应落盘' }
        })
        const events = await fetch(f.address + '/api' + root + '/events', {
          headers: { cookie: member.cookie },
          signal: deadline,
        })
        const receiver = model + ':1'
        const pending = member(root + '/assistant/chat', {
          model,
          receiver,
          acceptedReceiver: receiver,
          scope: 'message',
          text: '请生成一个标题',
        })
        assert.equal(await Promise.race([opened.promise, timeout, pending.then(() => false)]), true)
        const answer = await peer.inject({
          method: 'POST',
          url: '/api' + root + '/trash',
          headers: {
            host: new URL(f.address).host,
            origin: f.address,
            cookie: owner.cookie,
            'x-orbit': '1',
          },
          payload: { name: title, version: 1 },
        })
        assert.equal(answer.statusCode, 200)
        assert.equal(await Promise.race([stopped.promise, timeout]), true)
        assert.match(await events.text(), /"changed":true/)
        assert.match((await pending).at(-1).error, /已停止|变更/)
        assert.equal(
          await first(
            "SELECT m.id FROM chat_messages m JOIN conversations c ON m.thread=c.id WHERE c.project=$1 AND m.role='assistant'",
            id,
          ),
          undefined,
        )
        assert.equal(
          (await first('SELECT result FROM ai_calls WHERE project=$1', id)).result,
          '生成已取消',
        )
      } finally {
        stopped.resolve(false)
        stub.reset()
        await peer.close()
      }
    },
  )
  await t.test(
    'purge drains multiple batches and keeps bytes still used by a different project',
    async () => {
      const title = '多批文件'
      const { id } = await owner('/projects', { name: title })
      const current = await upload(id, 'current')
      await query(
        `INSERT INTO file_versions(file,number,author,bytes,mime,storage,digest)
       SELECT $1,i,$2,0,'application/octet-stream',gen_random_uuid(),'empty' FROM generate_series(2,505) i`,
        current.id,
        owner.id,
      )
      await query(
        `INSERT INTO file_versions(file,number,author,bytes,mime,storage,digest)
       SELECT $1,506,$2,bytes,mime,storage,digest FROM file_versions WHERE id=$3`,
        current.id,
        owner.id,
        unrelated.version,
      )
      await owner('/projects/' + id + '/trash', { name: title, version: 1 })
      await owner('/project-trash/' + id + '/purge', { name: title, version: 2 })
      assert.equal((await query('SELECT * FROM file_cleanup')).rowCount, 0)
      assert.equal((await readdir(dir)).length, 1)
      const survivor = await fetch(
        f.address + '/api/projects/' + other + '/files/' + unrelated.id + '/content',
        { headers: { cookie: owner.cookie } },
      )
      assert.equal(await survivor.text(), 'unrelated')
    },
  )
  await t.test('failed physical deletion remains queued and is retried on restart', async (step) => {
    const title = '待清理'
    const { id } = await owner('/projects', { name: title })
    const current = await upload(id, 'cleanup')
    // A directory at the object path makes unlink fail on Windows and Linux.
    // The collector must neither recurse into it nor drop the retry record.
    const held = key()
    await mkdir(join(dir, held))
    await query(
      `INSERT INTO file_versions(file,number,author,bytes,mime,storage,digest)
       VALUES($1,2,$2,0,'application/octet-stream',$3,'empty')`,
      current.id,
      owner.id,
      held,
    )
    const warnings = step.mock.method(console, 'warn', () => {})
    await owner('/projects/' + id + '/trash', { name: title, version: 1 })
    await owner('/project-trash/' + id + '/purge', { name: title, version: 2 })
    assert.ok(warnings.mock.callCount() >= 1)
    assert.deepEqual((await query('SELECT storage FROM file_cleanup')).rows, [{ storage: held }])
    assert.equal(await first('SELECT id FROM projects WHERE id=$1', id), undefined)
    await rmdir(join(dir, held))
    await f.restart()
    assert.equal((await query('SELECT * FROM file_cleanup')).rowCount, 0)
  })
  await t.test('competing restore and purge decisions have exactly one winner', async () => {
    const title = '并发处置'
    const { id } = await owner('/projects', { name: title })
    await owner('/projects/' + id + '/trash', { name: title, version: 1 })
    const responses = await Promise.all(
      ['restore', 'purge'].map((action) =>
        f.inject({
          method: 'POST',
          url: '/api/project-trash/' + id + '/' + action,
          headers: { 'x-orbit': '1', origin: f.address, cookie: owner.cookie },
          payload: action === 'restore' ? { version: 2 } : { name: title, version: 2 },
        }),
      ),
    )
    assert.deepEqual(responses.map((r) => r.statusCode).sort(), [200, 404])
    const active = (await owner('/me')).projects.some((row) => row.id === id)
    assert.equal(active, responses[0].statusCode === 200)
    assert.equal(
      (await owner('/project-trash')).items.some((row) => row.id === id),
      false,
    )
  })
})
