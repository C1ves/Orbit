import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { test } from 'node:test'
import { fixture } from './fixture.mjs'
import { login } from './pi-session.mjs'
import { plan } from './files-samples.mjs'
import { client, file } from './agent-client.mjs'

test('two independent HTTP agents deliver, revise and resume while Pi is off', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'orbit-workflow-'))
  process.env.ORBIT_UPLOADS = dir
  process.env.PI_FORCE_OFF = '1'
  const f = await fixture()
  t.after(async () => {
    await f.cleanup()
    await rm(dir, { recursive: true, force: true })
  })
  const register = (name) => login(f, { name, password: randomUUID() }, 'register')
  const a = await register('alpha'),
    b = await register('bravo'),
    operator = await register('operator')
  const p = (await a('/projects', { name: '校园开放日' })).id
  const other = (await a('/projects', { name: '隔离项目' })).id
  const P = '/projects/' + p
  await b('/projects/join', await a(P + '/invites', {}))
  const owner = (await a('/me')).user.id,
    uid = (await b('/me')).user.id
  const admin = (await operator('/me')).user.id
  await f.db.query('UPDATE users SET admin=true WHERE id=$1', [admin])
  const issue = (user, name, preset, extras = []) =>
    user(P + '/agents', { name, preset, extras, days: 1 })
  const scopes = ['files:read', 'files:revise', 'documents:read', 'documents:propose', 'canvases:read']
  const first = await issue(a, '协调助手', 'coordinate', scopes)
  const second = await issue(b, '交付助手', 'work', scopes)
  const third = await issue(b, '待办伙伴', 'read')
  const fourth = await issue(b, '另一个助手', 'work')
  const lead = client(f, first.token),
    worker = client(f, second.token),
    read = client(f, third.token),
    peer = client(f, fourth.token)
  const person = await lead.init(),
    team = await worker.init(),
    observer = await read.init()
  await peer.init()
  const pending = await lead(person.links.inbox)
  const resource = await lead('/files', file(plan()))
  let task, version, submission, cursor, comment, asset, doc
  await t.test('identity, project discovery, strict isolation and independent scopes', async () => {
    assert.equal(person.user.id, owner)
    assert.equal(team.user.id, uid)
    assert.equal(person.project.id, p)
    assert.deepEqual(observer.scopes, ['tasks:read'])
    assert.equal((await worker('/api/v1/projects')).items.length, 1)
    await read('/members', undefined, 403)
    await read('/files/' + resource.id, undefined, 403)
    await read('/api/v1/projects/' + other + '/inbox', undefined, 404)
    await read('/tasks', { title: '不可写' }, 403)
    await worker('/tasks', { title: '越权指派', assignee: owner }, 403)
    await worker('/api/v1/me', undefined, 401, { extra: { cookie: b.cookie } })
    await worker('/tasks', { title: '无幂等键' }, 400, { key: null })
    await b(P + '/agents', { name: '协调助手', preset: 'coordinate' }, 403)
    const personal = JSON.stringify(await b(P + '/agents'))
    assert.ok(
      !personal.includes(second.token) &&
        !personal.includes('fingerprint') &&
        !personal.includes('协调助手'),
    )
    const cookieOnly = await f.inject({ url: '/api/v1/me', headers: { cookie: b.cookie } })
    assert.equal(cookieOnly.statusCode, 401)
    const ordinary = await f.inject({
      url: '/api/me',
      headers: { authorization: 'Bearer ' + second.token, cookie: b.cookie },
    })
    assert.equal(ordinary.statusCode, 401)
  })
  await t.test('discover assignee, read a real PDF page and assign a sourced task once', async () => {
    const hit = (await lead('/search?q=' + encodeURIComponent('方案'))).items.find(
      (r) => r.kind === 'file',
    )
    assert.equal(hit.id, resource.id)
    const page = await lead('/files/' + hit.id + '/versions/' + hit.versionId + '/text?page=2')
    assert.match(JSON.stringify(page), /东门/)
    const member = (await lead('/members?q=' + encodeURIComponent('bravo'))).items[0]
    const body = {
      title: '制作签到页',
      description: '东门场次',
      acceptance: '有到场时间和签到状态',
      assignee: member.id,
      sources: [{ file: hit.id, versionId: hit.versionId, page: 2 }],
    }
    const key = randomUUID()
    task = await lead('/tasks', body, 200, { key })
    assert.deepEqual(await lead('/tasks', body, 200, { key }), task)
    await lead('/tasks', { ...body, title: '不同内容' }, 409, { key })
    const firstAssignment = (await worker(team.links.inbox)).items[0]
    assert.equal((await worker(firstAssignment.context)).task.due, null)
    const edit = await lead('/tasks/' + task.id, { version: task.version, due: '2027-04-01' }, 200, {
      method: 'PATCH',
    })
    version = edit.version
    const hand = (await worker(team.links.inbox)).items[0]
    assert.equal(hand.id, task.id)
    const context = await worker(hand.context)
    assert.equal(context.task.assignee, member.id)
    assert.equal(context.task.description, body.description)
    assert.equal(context.task.acceptance, body.acceptance)
    assert.equal(context.task.due, '2027-04-01')
    assert.equal(context.files[0].page, 2)
    assert.ok(context.task.allowedActions.includes('start'))
    assert.deepEqual((await read(hand.context)).files, [])
    assert.deepEqual((await read('/search?q=' + encodeURIComponent('方案'))).items, [])
    const changes = await lead('/changes?cursor=' + pending.cursor)
    assert.equal(changes.items.filter((e) => e.action === 'task.create').length, 1)
    assert.ok(changes.items.some((e) => e.agent === first.grant.id && e.actor === owner))
    await worker('/changes?cursor=' + pending.cursor, undefined, 409)
  })
  const checkpoint = async () => worker('/inbox')
  await t.test(
    'two clients compete to start, add one progress note and submit fixed versions',
    async () => {
      const path = '/tasks/' + task.id
      const start = await Promise.all(
        [worker, peer].map((send) => send(path + '/actions', { version, action: 'start' }, [200, 409])),
      )
      assert.equal(start.filter((r) => r.state === 'doing').length, 1)
      assert.equal(start.find((r) => r.code)?.currentVersion, version + 1)
      version++
      const key = randomUUID()
      comment = await worker(path + '/comments', { body: '页面已就绪，等待核对' }, 200, { key })
      assert.deepEqual(
        await worker(path + '/comments', { body: '页面已就绪，等待核对' }, 200, { key }),
        comment,
      )
      asset = await worker(
        '/files',
        file({ name: '签到表.md', buffer: '第一版，缺少时间', mimeType: 'text/markdown' }),
      )
      doc = await worker('/documents', { name: '验证报告', content: '已检查页面布局' })
      const delivery = await worker(path + '/files', {
        version,
        file: asset.id,
        versionId: asset.versionId,
      })
      version = delivery.version
      const proof = {
        version,
        action: 'submit',
        reason: '第一轮桌面验证完成',
        documents: [{ document: doc.id, versionId: doc.versionId }],
      }
      submission = await worker(path + '/actions', proof)
      assert.equal(submission.state, 'review')
      cursor = (await checkpoint()).cursor
      const review = (await lead('/inbox')).items[0]
      assert.equal(review.category, 'humanReview')
      const details = await a(P + path)
      assert.equal(details.comments.length, 1)
      assert.equal(details.comments[0].agentName, '交付助手')
      assert.equal(details.events[0].agentName, '交付助手')
      assert.ok(
        details.events[0].artifacts.some((x) => x.file === asset.id && x.versionId === asset.versionId),
      )
      assert.ok(
        details.events[0].artifacts.some((x) => x.document === doc.id && x.versionId === doc.versionId),
      )
      await lead(path + '/actions', { action: 'approve', version: submission.version }, [400, 403])
    },
  )
  await t.test(
    'a durable cursor catches the web return and a second delivery stays attributable',
    async () => {
      const path = '/tasks/' + task.id
      const returned = await a(P + path + '/actions', {
        action: 'return',
        version: submission.version,
        reason: '补到场时间',
      })
      const different = await worker('/changes?cursor=' + cursor + '&limit=1')
      assert.equal(different.items[0].reason, '补到场时间')
      assert.equal(different.items[0].source, 'web')
      assert.equal(different.items[0].recipient, uid)
      assert.deepEqual((await worker('/changes?cursor=' + cursor + '&limit=1')).items, different.items)
      assert.equal((await checkpoint()).items[0].category, 'returned')
      const secondAsset = await worker(
        '/files/' + asset.id + '/versions?base=' + asset.versionId,
        file({ name: '签到表.md', buffer: '第二版，含到场时间', mimeType: 'text/markdown' }),
      )
      const key = randomUUID()
      const body = {
        action: 'submit',
        version: returned.version,
        reason: '补上到场时间，已验证',
        files: [{ file: asset.id, versionId: secondAsset.versionId }],
      }
      const delivered = await worker(path + '/actions', body, 200, { key })
      assert.deepEqual(await worker(path + '/actions', body, 200, { key }), delivered)
      await worker(
        '/files/' + asset.id + '/versions?base=' + secondAsset.versionId,
        file({ name: '签到表.md', buffer: '第三版，另一个草案', mimeType: 'text/markdown' }),
      )
      await a(P + path + '/files', { file: resource.id }, 200, 'DELETE')
      await a(P + path + '/actions', { action: 'approve', version: delivered.version })
      const final = await worker(path + '/context')
      assert.equal(final.task.state, 'done')
      assert.equal(final.files.find((x) => x.id === asset.id).acceptedVersion, secondAsset.versionId)
      assert.equal(final.events.filter((x) => x.action === 'submit').length, 2)
      assert.ok(!final.files.some((f) => f.id === resource.id))
      assert.equal(final.events[0].action, 'approve')
      assert.deepEqual(final.events[0].artifacts, final.events[1].artifacts)
      assert.ok(final.events[0].artifacts.some((f) => f.file === resource.id && f.page === 2))
      const limited = await read(path + '/context')
      assert.ok(limited.events.every((e) => !e.artifacts.length))
      let more = true,
        seen = new Set(),
        current = different.cursor
      while (more) {
        const next = await worker('/changes?cursor=' + current + '&limit=2')
        for (const event of next.items) {
          assert.ok(!seen.has(event.id))
          seen.add(event.id)
        }
        current = next.cursor
        more = next.more
      }
      assert.ok(seen.size >= 4)
      assert.deepEqual((await worker('/changes?cursor=' + current)).items, [])
    },
  )
  await t.test('rotate, revoke a single grant, expire another and retain web access', async () => {
    const updated = await b(P + '/agents/' + second.grant.id + '/rotate', { days: 7 })
    await worker('/api/v1/me', undefined, 401)
    const next = client(f, updated.token)
    assert.equal((await next.init()).agent.id, second.grant.id)
    await next('/changes?cursor=' + cursor, undefined, 409)
    await operator('/admin/ops/agents/' + fourth.grant.id + '/revoke', { reason: '运维演练' })
    await peer('/api/v1/me', undefined, 401)
    await b(P + '/board')
    await next('/inbox')
    await lead('/inbox')
    await f.db.query("UPDATE agent_grants SET expires=now()-interval '1 minute' WHERE id=$1", [
      third.grant.id,
    ])
    await read('/api/v1/me', undefined, 401)
    const records =
      JSON.stringify((await f.db.query('SELECT * FROM agent_requests')).rows) +
      JSON.stringify((await f.db.query('SELECT * FROM platform_audit')).rows)
    for (const secret of [
      second.token,
      first.token,
      updated.token,
      '第一轮桌面验证完成',
      '补到场时间',
      '页面已就绪',
    ])
      assert.ok(!records.includes(secret))
    assert.equal(
      (await f.db.query("SELECT count(*) FROM task_events WHERE task=$1 AND action='create'", [task.id]))
        .rows[0].count,
      '1',
    )
  })
})
