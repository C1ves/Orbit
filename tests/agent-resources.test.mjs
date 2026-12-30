import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as Y from 'yjs'
import { z } from 'zod'
import { internalPath, publicPath } from '@orbit/contracts'
import { resources } from '../apps/api/src/agents/resources.ts'
import { visibleText } from '../apps/api/src/agents/resourceUtils.ts'
import { fixture } from './fixture.mjs'
import { login, pendingEdit, room } from './pi-session.mjs'
import { plan, noteFile, mapFile } from './files-samples.mjs'
import { assertAgentPayload } from './agent-contract.mjs'

test('resource operation schemas export as JSON Schema and private generated references are pruned', () => {
  const names = new Set()
  for (const op of resources) {
    assert.ok(!names.has(op.operationId))
    names.add(op.operationId)
    for (const schema of [op.query, op.body])
      if (schema) assert.ok(z.toJSONSchema(schema, { io: 'input' }))
  }
  const ctx = { p: 9, scopes: new Set(['documents:read']) }
  const value = visibleText(
    ctx,
    '[附件名](#/9/files?file=4&v=9) [会议](#/9/doc/2) [私密](https://orbit.example/#/2/doc/6) [画板](#/9/canvas/5)',
  )
  assert.equal(value, '[受限引用] [会议](#/9/doc/2) [受限引用] [受限引用]')
})

test('web links redact private captions, cross-project keys and invalid IDs together', () => {
  const project = 'kFH7M_ke'
  const ctx = {
    p: 12,
    project: { publicId: project },
    scopes: new Set(['tasks:read', 'documents:read']),
  }
  const doc = publicPath('/12/doc/18?version=71', { project, resource: 'pwWjD-kg' })
  const file = publicPath('/12/files?file=31&v=104', { project, file: 'Ig9X0a_A' })
  const allowed = '[日程](' + doc + ') /p/c/task/15'
  assert.equal(visibleText(ctx, allowed), allowed)
  for (const privateText of [
    '![附件](https://orbit.example' + file + ' "内部报告")',
    '[资料](</p/开放日-c/files/私人目录-i?file=31&v=104>)',
    '[附件[修订稿].pdf](http://[::1]:4310' + file + ')',
    'https://orbit.example/p/另一项目-d/doc/机密-i?version=71',
    '[同名](/p/其他-d/task/机密-15)',
    '[白板](/p/c/canvas/图纸-i?source=marker)',
    '[不合规](/p/c/doc/私密-0)',
    '[不合规](/p/机密-0/doc/日程-i)',
    '/p/别的项目-d/board',
    '[跨项目文档](' + doc.replace(project, 'Qk8d4s1D') + ')',
    file,
  ]) {
    assert.equal(visibleText(ctx, '前文 ' + privateText + '，后文'), '前文 [受限引用]，后文')
  }
  ctx.scopes.add('files:read')
  assert.equal(visibleText(ctx, file), file)
})

function form(sample) {
  const data = new FormData()
  data.set('file', new Blob([sample.buffer], { type: sample.mimeType }), sample.name)
  return data
}

async function grant(f, user, p, name, preset, extras) {
  const issue = await user('/projects/' + p + '/agents', { name, preset, days: 5, extras })
  assert.ok(issue.token && issue.grant.id)
  async function send(
    path,
    { data, key = randomUUID(), status = 200, headers = {}, bytes = false } = {},
  ) {
    const upload = data instanceof FormData
    const res = await fetch(f.address + '/api/v1/projects/' + p + path, {
      method: data ? 'POST' : 'GET',
      headers: {
        authorization: 'Bearer ' + issue.token,
        ...(data ? { 'Idempotency-Key': key } : {}),
        ...(data && !upload ? { 'Content-Type': 'application/json' } : {}),
        ...headers,
      },
      body: upload ? data : data ? JSON.stringify(data) : undefined,
    })
    const choices = Array.isArray(status) ? status : [status]
    assert.ok(
      choices.includes(res.status),
      path + ' expected ' + choices.join('/') + ' got ' + res.status,
    )
    if (bytes) return { bytes: Buffer.from(await res.arrayBuffer()), headers: res.headers }
    const payload = await res.text()
    assert.ok(
      !payload.includes(issue.token) &&
        !payload.includes('fingerprint') &&
        !payload.includes('"storage":') &&
        !payload.includes('"digest":'),
    )
    const result = JSON.parse(payload)
    if (res.ok) assertAgentPayload(data ? 'POST' : 'GET', res.url, result)
    if (res.status >= 400) assert.ok(result.requestId && result.message && result.code)
    return result
  }
  return Object.assign(send, { id: issue.grant.id })
}

test('external resource API: scoped discovery, collaboration, publication and exact file versions', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'orbit-agent-resources-'))
  process.env.ORBIT_UPLOADS = directory
  process.env.NODE_ENV = 'test'
  process.env.PI_MODE = 'off'
  delete process.env.ORBIT_ADMIN_PASSWORD_HASH
  const f = await fixture()
  t.after(async () => {
    await f.cleanup()
    await rm(directory, { recursive: true, force: true })
  })
  const account = (name) => login(f, { name, password: randomUUID() }, 'register')
  const owner = await account('files_a'),
    user = await account('files_b')
  const p = (await owner('/projects', { name: '活动方案成果' })).id
  const other = (await owner('/projects', { name: '另一项目' })).id
  const base = '/projects/' + p
  const { projects } = await owner('/me')
  const project = projects.find((row) => row.id === p).publicId
  const foreignProject = projects.find((row) => row.id === other).publicId
  const route = async (href) => {
    const target = new URL(href)
    assert.equal(target.origin, f.address)
    assert.match(target.pathname, /^\/p\/[\w-]{8}\/(task|canvas|doc|files?)\/[\w-]{8}$/)
    const { ids } = await owner('/links/resolve?path=' + encodeURIComponent(target.pathname))
    assert.equal(ids.project, p)
    return internalPath(target.pathname + target.search, (kind) => ids[kind])
  }
  await user('/projects/join', { code: (await owner(base + '/invites', {})).code })
  const read = async (sql, ...args) => (await f.db.query(sql, args)).rows[0]
  const staff = await grant(f, owner, p, '资料管理员', 'work', [
    'documents:read',
    'documents:propose',
    'canvases:read',
    'files:read',
    'files:revise',
  ])
  const worker = await grant(f, user, p, '交付助手', 'work', [
    'documents:read',
    'files:read',
    'files:revise',
  ])
  const limited = await grant(f, user, p, '仅文档', 'read', ['documents:read'])
  const basic = await grant(f, user, p, '仅读任务', 'read', [])
  const doc = async (project, name, content) =>
    (
      await owner('/projects/' + project + '/resources', {
        key: randomUUID(),
        kind: 'doc',
        name,
        content,
      })
    ).id
  const otherDoc = await doc(other, '隔离区文档', '仅在另一项目出现')
  const resource = await doc(
    p,
    '活动文档',
    '签到✅\n[保密附件名](#/' + p + '/files?file=342&v=4)\n计划安排',
  )
  const canvas = (
    await owner(base + '/resources', { key: randomUUID(), kind: 'canvas', name: '动线白板' })
  ).id
  const task = await owner(base + '/tasks', { key: randomUUID(), title: '制作签到页' })
  const path = '/documents/' + resource
  const pdf = plan(),
    handbook = noteFile()
  let delivered, edited

  await t.test(
    'search and canvas source links respect both membership and individual body grants',
    async () => {
      const id = randomUUID()
      const board = await room(f, owner, p, canvas)
      try {
        const shape = new Y.Map()
        shape.set('kind', 'note')
        shape.set('text', '签到在东门')
        shape.set('at', { x: 12, y: 24 })
        board.doc.getMap('shapes').set(id, shape)
        await board.sync()
        const hits = await staff('/search?q=' + encodeURIComponent('签到'))
        const hit = hits.items.find((h) => h.kind === 'task' && h.id === task.id)
        assert.equal(await route(hit.link), '/' + p + '/board?task=' + task.id)
        assert.ok(
          hits.items.some((h) => h.kind === 'doc' && h.id === resource && h.source?.startsWith('d-')),
        )
        const object = hits.items.find((h) => h.source === id)
        assert.equal(await route(object.link), '/' + p + '/canvas/' + canvas + '?source=' + id)
        const found = await staff('/canvases/' + canvas + '?source=' + id)
        assert.equal(found.items[0].text, '签到在东门')
        assert.equal(found.items[0].link, object.link)
        assert.equal(found.items[0].x, 12)
        const first = await staff('/search?q=' + encodeURIComponent('签到') + '&limit=1')
        assert.equal(first.next, 1)
        assert.equal(first.total, hits.total)
        const next = await staff('/search?q=' + encodeURIComponent('签到') + '&limit=1&offset=1')
        assert.notEqual(next.items[0].kind, first.items[0].kind)
        assert.equal((await basic('/search?q=' + encodeURIComponent('签到'))).total, 1)
        assert.equal((await basic('/search?kind=doc')).total, 0)
        assert.equal((await limited('/search?q=' + encodeURIComponent('保密附件名'))).total, 0)
        assert.ok(!(await limited(path)).content.includes('附件名'))
        assert.ok((await staff(path)).content.includes('保密附件名'))
        assert.equal((await staff('/search?q=' + encodeURIComponent('隔离区文档'))).total, 0)
        await basic(path, { status: 403 })
        await staff('/documents/' + otherDoc, { status: 404 })
        await worker('/canvases/' + canvas, { status: 403 })
        await staff('/search?limit=51', { status: 400 })
      } finally {
        await board.close()
      }
    },
  )

  await t.test(
    'task and comment links share stable keys without exposing a restricted caption',
    async () => {
      const title = '核对 [预算内页](/p/' + project + '/file/PSK6u-wE)'
      const note = await staff('/tasks', { data: { title } })
      assert.equal(await route(note.link), '/' + p + '/board?task=' + note.id)
      const taskPath = '/tasks/' + note.id
      const comment = await staff(taskPath + '/comments', { data: { body: title } })
      assert.equal(comment.link, note.link)
      const visible = await basic(taskPath + '/context')
      assert.equal(visible.task.title, '核对 [受限引用]')
      assert.equal(visible.comments[0].body, visible.task.title)
      assert.equal(visible.task.link, note.link)
      assert.ok(!decodeURIComponent(visible.task.link).includes('预算内页'))
      assert.equal((await basic('/search?q=' + encodeURIComponent('预算内页'))).total, 0)
    },
  )

  await t.test(
    'read real document history, catch unpersisted edits and preserve the original room on proposal',
    async () => {
      const live = await room(f, user, p, resource)
      try {
        const prior = await staff(path),
          source = { resource, revision: prior.revision, base: prior.base }
        const data = { name: '独立提案', content: '## 更新建议\n改在北门。', source }
        await worker('/documents', { data, status: 403 })
        await pendingEdit(f, resource, async () => {
          live.doc.getText('source').insert(0, '甲😀')
          await live.sync()
          const current = await staff(path + '?size=2')
          assert.equal(current.content, '甲')
          assert.equal(current.revision, prior.revision)
          assert.notEqual(current.base, prior.base)
          assert.ok((await staff(path + '?offset=' + current.next)).content.startsWith('😀'))
          const conflict = await staff('/documents', { data, status: 409 })
          assert.ok(JSON.stringify(conflict).includes('/documents/' + resource))
        })
        await owner(base + '/resources/' + resource + '/versions', {
          key: randomUUID(),
          title: '验收前快照',
        })
        const index = await staff(path + '?history=true')
        const first = index.items.find((v) => v.kind === 'initial')
        const old = await staff(path + '?version=' + first.versionId)
        assert.ok(first.stable && old.versionId === first.versionId)
        assert.equal(await route(old.link), '/' + p + '/doc/' + resource)
        assert.equal(old.versionLink, old.link + '?version=' + first.versionId)
        assert.equal(
          await route(old.versionLink),
          '/' + p + '/doc/' + resource + '?version=' + first.versionId,
        )
        assert.ok(!old.content.startsWith('甲') && !old.base)
        const unrelated = await staff('/documents/' + otherDoc + '?history=true', { status: 404 })
        assert.ok(!JSON.stringify(unrelated).includes('隔离区文档'))
        const otherId = (await read('SELECT id FROM document_versions WHERE resource=$1', otherDoc)).id
        await staff(path + '?version=' + otherId, { status: 404 })
        const current = await staff(path)
        data.source = { resource, revision: current.revision, base: current.base }
        const key = randomUUID()
        const proposal = await staff('/documents', { data, key })
        assert.notEqual(proposal.id, resource)
        const info = await staff('/documents/' + proposal.id + '?history=true')
        assert.equal(info.items[0].versionId, proposal.versionId)
        assert.equal(proposal.versionLink, proposal.link + '?version=' + proposal.versionId)
        assert.equal(info.items[0].agent, staff.id)
        assert.deepEqual(info.items[0].authors, [(await owner('/me')).user.id])
        assert.equal((await staff('/documents', { data, key })).id, proposal.id)
        const draft = await staff('/documents/' + proposal.id)
        assert.ok(
          draft.content.includes('(#/' + p + '/doc/' + resource + ')') &&
            draft.content.endsWith(data.content),
        )
        assert.equal(live.doc.getText('source').toString(), current.content)
        assert.equal(
          (
            await read(
              'SELECT count(*)::int AS n FROM resources WHERE project=$1 AND agent=$2',
              p,
              staff.id,
            )
          ).n,
          1,
        )
        await staff('/documents', { data: { ...data, content: '重复键改写' }, key, status: 409 })
        const authored = await worker('/documents', {
          data: { name: '交付说明', content: '已经核验。' },
        })
        assert.equal((await staff('/documents/' + authored.id)).content, '已经核验。')
      } finally {
        await live.close()
      }
    },
  )

  await t.test(
    'real multipart, PDF pages, historical bytes, scoped revisions and upload rollback',
    async () => {
      const key = randomUUID()
      delivered = await staff('/files', { data: form(pdf), key })
      assert.ok(delivered.versionId && delivered.number === 1)
      assert.deepEqual(await staff('/files', { data: form(pdf), key }), delivered)
      await staff('/files', { data: form(handbook), key, status: 409 })
      const file = '/files/' + delivered.id
      const latest = file + '/versions/' + delivered.versionId
      const update = file + '/versions?base=' + delivered.versionId
      await basic(file, { status: 403 })
      await basic(latest, { status: 403 })
      await limited(latest + '/text?page=2', { status: 403 })
      const names = await staff('/search?kind=file')
      assert.ok(
        names.items.some((v) => v.versionId === delivered.versionId && v.link === delivered.link),
      )
      assert.equal((await limited('/search?kind=file')).total, 0)
      const part = await staff(latest + '/text?page=2')
      assert.equal(part.page, 2)
      assert.equal(part.pages, 2)
      assert.ok(part.text.length > 0 && part.link.endsWith('&page=2'))
      const location = '/files?file=' + delivered.id + '&v=' + delivered.versionId
      assert.equal(await route(delivered.link), '/' + p + location)
      assert.equal(await route(part.link), '/' + p + location + '&page=2')
      await staff(latest + '/text?page=3', { status: 400 })
      const range = await staff(latest, { bytes: true, headers: { Range: 'bytes=0-7' }, status: 206 })
      assert.ok(range.bytes.equals(pdf.buffer.subarray(0, 8)))
      assert.ok(range.headers.get('content-range').startsWith('bytes 0-7/'))
      assert.ok(range.headers.get('content-disposition').startsWith('attachment'))
      const newer = plan(true)
      await worker(update, { data: form(newer), status: 403 })
      const key2 = randomUUID()
      edited = await staff(update, { data: form(newer), key: key2 })
      assert.equal(edited.number, 2)
      assert.deepEqual(await staff(update, { data: form(newer), key: key2 }), edited)
      const conflict = await staff(update, { data: form(pdf), status: 409 })
      assert.ok(JSON.stringify(conflict).includes(file))
      const index = await staff(file + '?limit=1')
      assert.equal(index.versionId, edited.versionId)
      assert.equal(index.total, 2)
      assert.equal(index.next, 1)
      assert.equal((await staff(file + '?limit=1&offset=1')).items[0].versionId, delivered.versionId)
      assert.ok((await staff(latest, { bytes: true })).bytes.equals(pdf.buffer))
      const guide = await worker('/files', { data: form(handbook) })
      const section = await worker(
        '/files/' +
          guide.id +
          '/versions/' +
          guide.versionId +
          '/text?heading=' +
          encodeURIComponent('接待安排'),
      )
      assert.ok(section.text.startsWith('## 接待安排') && section.line === 3)
      await staff(file + '/versions/' + guide.versionId, { status: 404 })
      const counts = await read(
        'SELECT count(*)::int AS n,count(*) FILTER(WHERE agent=$1)::int AS own FROM file_versions',
        staff.id,
      )
      assert.deepEqual(counts, { n: 3, own: 2 })
      const actual = await readdir(directory)
      assert.ok(actual.length === 3 && actual.every((name) => !name.endsWith('.part')))
      const folder = await owner(base + '/files/folders', { key: randomUUID(), name: '资料库' })
      const folderLink = (await staff('/search?kind=folder')).items[0].link
      assert.equal(await route(folderLink), '/' + p + '/files/' + folder.id)
      const previewDoc = await doc(p, '预览引用', '[附件别名](' + part.link + ')')
      const folderDoc = await doc(p, '目录引用', folderLink + '?file=' + delivered.id)
      const legacyDoc = await doc(p, '历史引用', '#/' + p + location)
      const foreignDoc = await doc(
        p,
        '外部引用',
        part.link.replace('/p/' + project + '/', '/p/' + foreignProject + '/'),
      )
      assert.equal((await limited('/documents/' + previewDoc)).content, '[受限引用]')
      assert.equal((await staff('/documents/' + foreignDoc)).content, '[受限引用]')
      assert.equal((await limited('/search?q=' + encodeURIComponent('附件别名'))).total, 0)
      assert.equal((await staff('/search?q=' + encodeURIComponent('附件别名'))).total, 1)
      await owner(base + file, { name: '展示资料.pdf' }, 200, 'PATCH')
      const renamed = await staff(latest + '/text?page=2')
      assert.equal(part.link, renamed.link)
      assert.deepEqual(await staff('/files', { data: form(pdf), key }), delivered)
      await owner(base + '/files/batch', { key: randomUUID(), action: 'trash', ids: [delivered.id] })
      const impact = await owner(base + '/files/impact', { ids: [delivered.id] })
      assert.deepEqual(
        new Set(impact.resources.map((r) => r.id)),
        new Set([previewDoc, folderDoc, legacyDoc]),
      )
      await staff(latest, { status: 404 })
      await staff('/files', { data: form(pdf), key, status: 404 })
      assert.equal((await staff('/search?kind=file')).total, 1)
      await owner(base + '/files/batch', { key: randomUUID(), action: 'restore', ids: [delivered.id] })
      assert.equal((await staff(file)).versionId, edited.versionId)
      assert.equal((await readdir(directory)).length, 3)
    },
  )
  await t.test('Agent can publish originals without making them readable as documents', async () => {
    for (const name of ['内容类型错误.pdf', '设计 第2版.tar.gz', 'Makefile']) {
      const data = Buffer.from([0, 3, 0xff])
      const r = await staff('/files', {
        data: form({ name, mimeType: 'application/pdf', buffer: data }),
      })
      const path = '/files/' + r.id + '/versions/' + r.versionId
      const original = await staff(path, { bytes: true })
      assert.deepEqual(original.bytes, data)
      assert.equal(
        decodeURIComponent(original.headers.get('content-disposition')),
        "attachment; filename*=UTF-8''" + name,
      )
      await staff(path + '/text', { status: 415 })
      await limited(path, { status: 403 })
    }
  })
  await t.test(
    'canvas images use exact project and file checks before counts and pagination',
    async () => {
      const canvasOnly = await grant(f, user, p, '白板摘要', 'read', ['canvases:read'])
      const local = await staff('/files', { data: form(mapFile()) })
      const outside = await grant(f, owner, other, '另一个项目', 'work', ['files:read'])
      const foreign = await outside('/files', { data: form(mapFile(true)) })
      const board = await room(f, user, p, canvas)
      const draw = (kind, extra = {}) => {
        const value = new Y.Map()
        const key = randomUUID()
        for (const [prop, v] of Object.entries({ kind, at: { x: 10, y: 120 }, w: 64, h: 45, ...extra }))
          value.set(prop, v)
        board.doc.getMap('shapes').set(key, value)
        return key
      }
      try {
        draw('arrow')
        const image = draw('image', { file: local.id, version: local.versionId })
        draw('image', { file: foreign.id, version: foreign.versionId })
        draw('image', { file: local.id, version: foreign.versionId })
        await board.sync()
        const path = '/canvases/' + canvas
        const list = await staff(path)
        assert.deepEqual(list.items.map((i) => i.kind).sort(), ['arrow', 'image', 'note'])
        assert.equal(list.items.find((item) => item.kind === 'image').image.link, local.link)
        assert.equal((await canvasOnly(path)).total, 2)
        assert.equal((await canvasOnly(path + '?source=' + image)).total, 0)
        await owner(base + '/files/batch', { key: randomUUID(), action: 'trash', ids: [local.id] })
        assert.equal((await staff(path)).total, 2)
        await staff('/files/' + foreign.id + '/versions/' + foreign.versionId, { status: 404 })
      } finally {
        await board.close()
      }
    },
  )
  await t.test(
    'a work-only agent can publish and retry its own receipt but cannot enumerate files',
    async () => {
      const uploader = await grant(f, user, p, '只交付', 'work', [])
      const sample = noteFile('签到记录.md')
      const key = randomUUID()
      const [a, b] = await Promise.all([1, 2].map(() => uploader('/files', { key, data: form(sample) })))
      assert.deepEqual(a, b)
      assert.equal((await uploader('/search?kind=file')).total, 0)
      await uploader('/files/' + a.id, { status: 403 })
      await uploader('/files/' + a.id + '/versions/' + a.versionId, { status: 403 })
      await uploader('/files/' + a.id + '/versions?base=' + a.versionId, {
        data: form(sample),
        status: 403,
      })
      await user(base + '/agents/' + uploader.id + '/revoke', {})
      await uploader('/files', { key, data: form(sample), status: 401 })
      assert.equal((await staff('/files/' + a.id)).total, 1)
    },
  )
  await t.test(
    'two agents race one version, then handover removes old powers without enlarging existing scopes',
    async () => {
      const name = '补充交付.md'
      const a = await worker('/files', { data: form(noteFile(name)) })
      const path = '/files/' + a.id
      const revise = path + '/versions?base=' + a.versionId
      const pair = await Promise.all(
        [staff, worker].map((agent, i) =>
          agent(revise, { data: form(noteFile(name, '修订 ' + i)), status: [200, 409] }),
        ),
      )
      const success = pair.filter((row) => row.versionId)
      assert.equal(success.length, 1)
      assert.equal(pair.find((row) => row.requestId).currentVersion, success[0].versionId)
      assert.equal((await staff(path)).total, 2)
      const key = randomUUID()
      const current = path + '/versions?base=' + success[0].versionId
      const v3 = await staff(current, { data: form(noteFile(name)), key })
      assert.equal(v3.number, 3)
      const version = async () => (await owner(base + '/board')).project.version
      const archived = await owner(base + '/archive', { version: await version() })
      await staff(current, { data: form(noteFile(name)), key, status: 409 })
      await staff('/documents', { data: { name: '归档后', content: '不写入' }, status: 409 })
      assert.equal((await worker(path)).versionId, v3.versionId)
      await owner(base + '/restore', { version: archived.version })
      assert.deepEqual(await staff(current, { data: form(noteFile(name)), key }), v3)
      const transfer = async (from, to) => {
        const before = await version()
        const candidate = (await to('/me')).user.id
        const request = await from(base + '/transfer', { candidate, version: before })
        await to(base + '/accept', { transfer: request.id, version: before })
      }
      await transfer(owner, user)
      await staff(current, { data: form(noteFile(name)), key, status: 403 })
      await worker('/files/' + delivered.id + '/versions?base=' + edited.versionId, {
        data: form(pdf),
        status: 403,
      })
      await transfer(user, owner)
      await staff(current, { data: form(noteFile(name)), key, status: 403 })
      assert.equal((await staff(path)).total, 3)
      assert.ok((await readdir(directory)).every((n) => !n.endsWith('.part')))
    },
  )
  await t.test(
    'read after full API and database restart retains agents, version history and live edits',
    async () => {
      const before = await staff(path)
      await f.restart()
      const after = await staff(path)
      assert.equal(after.content, before.content)
      assert.equal(after.base, before.base)
      assert.equal(new URL(after.link).pathname, new URL(before.link).pathname)
      assert.equal(await route(after.link), '/' + p + '/doc/' + resource)
      const old = '/files/' + delivered.id + '/versions/' + delivered.versionId
      assert.ok((await staff(old, { bytes: true })).bytes.equals(pdf.buffer))
      const latest = await staff('/files/' + delivered.id)
      assert.equal(latest.versionId, edited.versionId)
      assert.equal(new URL(latest.link).pathname, new URL(delivered.link).pathname)
      assert.equal(
        await route(latest.link),
        '/' + p + '/files?file=' + delivered.id + '&v=' + edited.versionId,
      )
      await basic(old, { status: 403 })
    },
  )
})
