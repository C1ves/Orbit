import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readdir, rm, symlink, link } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID as key } from 'node:crypto'
import { createCanvas } from '@napi-rs/canvas'
import { request } from 'node:http'

process.env.PI_MODE = 'off'
process.env.ORBIT_FILE_MB = '5'
const { fixture } = await import('./fixture.mjs')
const { prepareStorage } = await import('../apps/api/src/files/storage.ts')
const { fileBytes } = await import('../apps/api/src/files/catalog.ts')
const { fileContent } = await import('../apps/api/src/pi/fileContent.ts')
test('storage stays outside the web root, including directory aliases', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'orbit-root-'))
  t.after(async () => {
    delete process.env.ORBIT_UPLOADS
    await rm(dir, { recursive: true, force: true })
  })
  const web = fileURLToPath(new URL('../apps/web/public/', import.meta.url))
  process.env.ORBIT_UPLOADS = web
  await assert.rejects(prepareStorage(), /前端目录/)
  const linked = join(dir, 'alias')
  await symlink(web, linked, process.platform === 'win32' ? 'junction' : 'dir')
  process.env.ORBIT_UPLOADS = linked
  await assert.rejects(prepareStorage(), /前端目录/)
})
test('shared file identity, revisions, permissions and durable associations', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'orbit-files-'))
  process.env.ORBIT_UPLOADS = dir
  const f = await fixture()
  t.after(async () => {
    await f.cleanup()
    await rm(dir, { recursive: true, force: true })
  })
  function session() {
    let cookie = ''
    const send = async (path, body, expected = 200, method = body ? 'POST' : 'GET', headers = {}) => {
      const form = body instanceof FormData
      const r = await fetch(f.address + '/api' + path, {
        method,
        headers: {
          cookie,
          origin: f.address,
          'x-orbit': '1',
          ...(body && !form ? { 'content-type': 'application/json' } : {}),
          ...headers,
        },
        body: form ? body : body ? JSON.stringify(body) : undefined,
      })
      cookie = r.headers.get('set-cookie')?.split(';')[0] || cookie
      if (r.status !== expected)
        assert.fail(
          method +
            ' ' +
            path.split('?')[0] +
            ' expected ' +
            expected +
            ' got ' +
            r.status +
            ' ' +
            (await r.text()).slice(0, 140),
        )
      return r
    }
    const api = async (...args) => (await send(...args)).json()
    const register = (name) => api('/auth/register', { name, password: key() })
    return { api, send, register, auth: () => cookie }
  }
  const a = session(),
    b = session(),
    other = session()
  await Promise.all([a.register('alpha'), b.register('bravo'), other.register('charlie')])
  const p = (await a.api('/projects', { name: '阅读节' })).id
  const root = '/projects/' + p,
    files = root + '/files'
  const uid = (await b.api('/me')).user.id
  await b.api('/projects/join', { code: (await a.api(root + '/invites', {})).code })
  const folder = async (name, parent = null) =>
    (await a.api(files + '/folders', { key: key(), name, parent })).id
  const fileList = async (user = a) => (await user.api(files)).entries
  const get = async (id) => (await fileList()).find((e) => e.id === id)
  const post = async (user, name, content, opts = {}, expected = 200) => {
    const form = new FormData()
    form.append('file', new Blob([content]), name)
    return user.api(files + '/upload?' + new URLSearchParams({ key: key(), ...opts }), form, expected)
  }
  const batch = (user, action, ids, parent, expected = 200) =>
    user.api(files + '/batch', { action, ids, parent, key: key() }, expected)
  const parent = await folder('项目资料'),
    child = await folder('交付', parent)
  const v1 = '东门集合',
    v2 = '北门集合'
  const op = key()
  const first = await post(a, '安排.md', v1, { key: op, parent })
  const url = files + '/' + first.id
  const content = url + '/content'
  await t.test('a team without tasks sees only its current documents and live files', async () => {
    const materials = async () => (await b.api('/me')).projects.find((row) => row.id === p).materials
    assert.deepEqual(await materials(), { docs: 1, files: 1 })
    await batch(a, 'trash', [parent])
    assert.deepEqual(await materials(), { docs: 1, files: 0 })
    await batch(a, 'restore', [parent])
    assert.deepEqual(await materials(), { docs: 1, files: 1 })
    assert.equal(
      (await other.api('/me')).projects.some((row) => row.id === p),
      false,
    )
  })
  await t.test('same key retries once, same name needs an explicit choice', async () => {
    assert.deepEqual(await post(a, '安排.md', v1, { key: op, parent }), first)
    await post(a, '安排.md', v2, { key: op, parent }, 409)
    await post(a, '安排.md', v2, { parent }, 409)
    const second = await post(b, '安排.md', v2, { parent, mode: 'keep' })
    assert.equal((await get(second.id)).name, '安排 (2).md')
    assert.equal((await readdir(dir)).length, 2)
    assert.equal(await (await b.send(content)).text(), v1)
    assert.equal(
      (await a.api(root + '/search?q=' + encodeURIComponent('安排'))).items.filter(
        (x) => x.kind === 'file',
      ).length,
      2,
    )
  })
  await t.test('nested folders and whole-batch permission checks', async () => {
    await batch(a, 'move', [parent], child, 409)
    await batch(a, 'move', [child], child, 409)
    const ours = await post(b, '平面图.md', '乙制作')
    await batch(b, 'move', [ours.id, first.id], child, 403)
    assert.equal((await get(ours.id)).parent, null)
    await batch(b, 'trash', [parent], undefined, 403)
    await b.api(url, { name: '试改.md' }, 403, 'PATCH')
    await post(b, '安排.md', '变化', { mode: 'update', target: first.id, base: first.version }, 403)
    await a.api(url, { name: '新安排.md' }, 200, 'PATCH')
    await batch(a, 'move', [first.id], child)
    assert.equal((await get(first.id)).parent, child)
    await f.db.query("UPDATE users SET admin=true WHERE name='charlie'")
    await other.api(files, null, 404)
    await other.send(content, null, 404)
    await other.api(url + '/versions', null, 404)
    await other.api(files + '/folders', { name: '资料', key: key() }, 404)
    const second = (await b.api('/projects', { name: '另一个项目' })).id
    await b.send('/projects/' + second + '/files/' + first.id + '/content', null, 404)
  })
  const task = (await a.api(root + '/tasks', { key: key(), title: '安排集合', assignee: uid })).id
  const item = root + '/tasks/' + task
  await t.test(
    'acceptance freezes the file revision, moving or publishing keeps the file id',
    async () => {
      await b.api(item + '/files', { file: first.id })
      await b.api(item + '/actions', { action: 'start', version: 1 })
      await b.api(item + '/actions', { action: 'submit', version: 2 })
      await a.api(item + '/actions', { action: 'approve', version: 3 })
      const results = await Promise.all(
        [v2, '南门集合'].map((s) =>
          post(a, '安排.md', s, { mode: 'update', target: first.id, base: first.version }),
        ),
      )
      assert.deepEqual(results.map((r) => r.conflict).sort(), [false, true])
      assert.equal((await get(first.id)).version, results.find((r) => !r.conflict).version)
      const revisions = (await b.api(url + '/versions')).versions
      assert.equal(revisions.length, 3)
      assert.deepEqual(
        revisions.map((r) => r.number),
        [3, 2, 1],
      )
      assert.equal((await b.api(files)).links[0].acceptedVersion, first.version)
      assert.equal(await (await b.send(content + '?version=' + first.version)).text(), v1)
      await a.api(url + '/versions', { key: key(), base: first.version, version: first.version }, 409)
      const base = (await get(first.id)).version
      const restore = await a.api(url + '/versions', { key: key(), base, version: first.version })
      assert.equal(restore.number, 4)
      assert.equal(await (await a.send(content)).text(), v1)
      await b.api(url + '/versions', { key: key(), base: restore.version, version: first.version }, 403)
      await a.api(item + '/actions', { action: 'archive', version: 4 })
      assert.equal((await a.api(files)).links.length, 1)
    },
  )
  await t.test('keeping the current revision clears the conflict on another device', async () => {
    const before = await b.api(root + '/sync')
    const current = before.files.entries.find((row) => row.id === first.id)
    assert.equal(current.conflict, true)
    const revisions = (await b.api(url + '/versions')).versions
    const conflict = revisions.find((row) => row.conflict)
    const keep = { key: key(), base: current.version, version: conflict.id, keepCurrent: true }
    await a.api(url + '/versions', keep)
    const delta = await b.api(root + '/sync?cursor=' + before.cursor)
    assert.equal(delta.base, before.cursor)
    assert.deepEqual(delta.files, { put: [{ ...current, conflict: false }], remove: [] })
    assert.equal((await b.api(url + '/versions')).versions.length, revisions.length)
    await a.api(url + '/versions', { ...keep, key: key() })
    assert.equal((await b.api(root + '/sync?cursor=' + delta.cursor)).cursor, delta.cursor)
  })
  await t.test('arbitrary bytes round-trip as attachments without invoking readers', async () => {
    const raw = Buffer.from([0, 255, 3, 0, 17, 34])
    const samples = [
      ['方案 第2版 (终稿)+100%.tar.gz', raw, 'archive'],
      ['模型.自定义-格式', raw],
      ['LICENSE', Buffer.alloc(0)],
      ['.gitignore', 'dist/'],
      ['入口.html', '<h1>页面</h1>'],
      ['插图.svg', '<svg xmlns="http://www.w3.org/2000/svg"/>'],
      ['本地工具.EXE', raw],
      ['config.json', '{"id":4}'],
      ['内容不符.pdf', 'plain text', 'pdf'],
      ['内容不符.png', raw, 'image'],
      ['非 UTF-8.txt', Buffer.from([0xff, 0xfe, 0x61, 0]), 'text'],
      ['二进制.md', raw, 'markdown'],
      ['长文.md', 'a'.repeat(4 * 1024 * 1024 + 1), 'markdown'],
    ]
    for (const [name, value, kind = 'other'] of samples) {
      const data = new FormData()
      data.append('file', new Blob([value], { type: 'image/png' }), name)
      const r = await a.api(files + '/upload?key=' + key(), data)
      const row = await get(r.id)
      assert.equal(row.kind, kind)
      assert.equal(row.name, name)
      assert.equal(row.mime, 'application/octet-stream')
      assert.ok(!('storage' in row))
      const path = files + '/' + r.id + '/content'
      const res = await b.send(path + '?mode=preview')
      const disposition = res.headers.get('content-disposition')
      assert.ok(disposition.startsWith('attachment;'))
      assert.equal(decodeURIComponent(disposition.split("filename*=UTF-8''")[1]), name)
      assert.equal(res.headers.get('content-type'), 'application/octet-stream')
      assert.equal(res.headers.get('x-content-type-options'), 'nosniff')
      assert.equal(res.headers.get('cache-control'), 'no-store')
      assert.match(res.headers.get('content-security-policy'), /sandbox/)
      assert.equal(res.headers.get('cross-origin-resource-policy'), 'same-origin')
      assert.deepEqual(Buffer.from(await res.arrayBuffer()), Buffer.from(value))
      await b.send(path + '?mode=thumb', null, 415)
      await other.send(path + '?mode=download', null, 404)
      const blob = await fileBytes(f.db, p, r.id)
      assert.match(blob.storage, /^[0-9a-f-]{36}$/)
      assert.equal(res.headers.get('x-orbit-sha256'), blob.digest)
      assert.equal(res.headers.get('x-orbit-version'), String(row.version))
      const read = await fileContent(blob, { offset: 0 }, true, AbortSignal.timeout(2000))
      assert.equal(read.text, '')
      assert.equal(read.image, undefined)
      assert.match(read.limits, /仅能查阅文件信息/)
    }
  })
  await t.test(
    'preserve compound suffixes and refuse a shared disk inode during local reads',
    async () => {
      await post(a, '交付.tar.gz', 'one')
      const next = await post(a, '交付.tar.gz', 'two', { mode: 'keep' })
      assert.equal((await get(next.id)).name, '交付 (2).tar.gz')
      const tag = await post(a, '样本 🔭.md', 'example')
      const blob = await fileBytes(f.db, p, tag.id)
      const alias = join(dir, 'backup-alias')
      await link(join(dir, blob.storage), alias)
      try {
        await a.send(files + '/' + tag.id + '/content', null, 410)
        await assert.rejects(
          fileContent(blob, { offset: 0 }, true, AbortSignal.timeout(1000)),
          /原文件暂时不可用/,
        )
      } finally {
        await rm(alias)
      }
      const original = await b.send(files + '/' + tag.id + '/content')
      assert.equal(await original.text(), 'example')
    },
  )
  await t.test('only verified revisions are previewable, even after restore and rename', async () => {
    const name = '讨论记录.md'
    const draft = await post(a, name, '旧版')
    const path = files + '/' + draft.id
    const binary = await post(a, name, Buffer.from([0, 1, 2]), {
      mode: 'update',
      target: draft.id,
      base: draft.version,
    })
    assert.equal((await get(draft.id)).mime, 'application/octet-stream')
    const old = await b.send(path + '/content?version=' + draft.version)
    assert.match(old.headers.get('content-disposition'), /^inline/)
    assert.equal(await old.text(), '旧版')
    const next = await a.api(path + '/versions', {
      key: key(),
      base: binary.version,
      version: draft.version,
    })
    assert.equal((await get(draft.id)).mime, 'text/plain')
    await a.api(path, { name: '归档 第2版.md' }, 200, 'PATCH')
    const saved = await b.send(path + '/content?version=' + binary.version)
    assert.equal(
      decodeURIComponent(saved.headers.get('content-disposition')),
      "attachment; filename*=UTF-8''归档 第2版.md",
    )
    assert.deepEqual(Buffer.from(await saved.arrayBuffer()), Buffer.from([0, 1, 2]))
    await post(a, '更改类型.svg', 'abc', { mode: 'update', target: draft.id, base: next.version }, 400)
    const one = await post(a, '资料.ZIP', 'first')
    const two = await post(a, '资料.ZIP', 'second', {
      mode: 'update',
      target: one.id,
      base: one.version,
    })
    assert.equal(two.number, 2)
    const partial = await b.send(files + '/' + one.id + '/content', null, 206, 'GET', {
      range: 'bytes=1-3',
    })
    assert.match(partial.headers.get('content-disposition'), /^attachment/)
    assert.equal(await partial.text(), 'eco')
  })
  await t.test(
    'invalid names, interrupted streams, size limits and rollbacks leave no new bodies',
    async () => {
      const list = await readdir(dir)
      await post(a, '无效:名称.bin', 'text', {}, 400)
      await post(a, '超限.bin', new Uint8Array(5 * 1024 * 1024 + 1), {}, 413)
      await post(a, '超限.pdf', new Uint8Array(5 * 1024 * 1024 + 1), {}, 413)
      await post(a, 'bad.md', 'x', { task: 999999 }, 404)
      await a.api(files + '/folders', { name: '非法/目录', key: key() }, 400)
      const aborted = request(f.address + '/api' + files + '/upload?key=' + key(), {
        method: 'POST',
        headers: {
          cookie: a.auth(),
          'x-orbit': '1',
          origin: f.address,
          'Content-Type': 'multipart/form-data; boundary=upload',
        },
      })
      aborted.on('error', () => {})
      aborted.write(
        '--upload\r\nContent-Disposition: form-data; name="file"; filename="interrupted.txt"\r\nContent-Type: text/plain\r\n\r\n' +
          'a'.repeat(30000),
      )
      await new Promise((r) => setTimeout(r, 100))
      aborted.destroy()
      for (let i = 0; i < 40 && (await readdir(dir)).length > list.length; i++)
        await new Promise((r) => setTimeout(r, 50))
      assert.deepEqual((await readdir(dir)).sort(), list.sort())
    },
  )
  await t.test('range, private thumbnails, revocation and service restart', async () => {
    const png = createCanvas(20, 20).toBuffer('image/png')
    const photo = await post(a, '布局.png', png)
    const file = files + '/' + photo.id + '/content'
    assert.equal((await b.send(file + '?mode=thumb')).headers.get('content-type'), 'image/png')
    const r = await b.send(file, null, 206, 'GET', { range: 'bytes=0-9' })
    assert.equal(r.headers.get('content-range'), 'bytes 0-9/' + png.length)
    assert.deepEqual(Buffer.from(await r.arrayBuffer()), png.subarray(0, 10))
    await b.send(file, null, 416, 'GET', { range: 'bytes=999999-' })
    // An existing assignee may be protected by the task FK. Use a separate visitor to verify revocation.
    const visitor = session()
    await visitor.register('visitor')
    await visitor.api('/projects/join', { code: (await a.api(root + '/invites', {})).code })
    const guest = (await visitor.api('/me')).user.id
    await visitor.send(file)
    await f.db.query('DELETE FROM project_members WHERE project=$1 AND uid=$2', [p, guest])
    await visitor.send(file, null, 404)
    await visitor.api(files + '/' + photo.id + '/versions', null, 404)
    await f.restart()
    assert.deepEqual(Buffer.from(await (await a.send(file + '?mode=download')).arrayBuffer()), png)
    assert.equal(await (await a.send(content)).text(), v1)
  })
  await t.test(
    'batch restore keeps the original folder even when its child was trashed earlier',
    async () => {
      const top = await folder('设计')
      const nested = await folder('插图', top)
      const original = await post(a, '尺寸.txt', '原稿', { parent: nested })
      await batch(a, 'trash', [original.id])
      const replacement = await post(a, '尺寸.txt', '改稿', { parent: nested })
      await batch(a, 'trash', [top])
      await batch(a, 'restore', [original.id, top])
      assert.equal((await get(original.id)).parent, nested)
      assert.equal((await get(original.id)).name, '尺寸 (2).txt')
      assert.equal((await get(replacement.id)).name, '尺寸.txt')
      await batch(a, 'trash', [original.id])
      await batch(a, 'trash', [nested])
      await batch(a, 'restore', [nested, original.id])
      assert.equal((await get(original.id)).parent, nested)
      await batch(a, 'trash', [original.id])
      await batch(a, 'trash', [nested])
      await batch(a, 'restore', [original.id])
      assert.equal((await get(original.id)).parent, null)
    },
  )
  await t.test(
    'trash freezes links, restore resolves collisions, permanent removal respects references',
    async () => {
      await batch(a, 'trash', [first.id])
      await b.send(content, null, 404)
      assert.equal((await a.api(files + '/impact', { ids: [first.id] })).tasks[0].id, task)
      await post(a, '新安排.md', '新文件', { parent: child })
      await batch(a, 'restore', [first.id])
      assert.equal((await get(first.id)).name, '新安排 (2).md')
      assert.equal(await (await b.send(content)).text(), v1)
      await batch(a, 'trash', [first.id])
      await batch(a, 'trash', [child])
      await batch(a, 'purge', [child])
      await batch(a, 'restore', [first.id])
      assert.equal((await get(first.id)).parent, null)
      await a.api(item, { version: 5 }, 200, 'DELETE')
      assert.equal((await a.api(files)).links.length, 0)
      assert.equal(await (await a.send(content)).text(), v1)
      await batch(a, 'trash', [first.id])
      await batch(a, 'purge', [first.id])
      await a.send(content, null, 404)
      assert.equal(
        (await f.db.query('SELECT count(*)::int n FROM file_versions WHERE file=$1', [first.id])).rows[0]
          .n,
        0,
      )
      assert.equal(
        (await f.db.query('SELECT count(DISTINCT storage)::int n FROM file_versions')).rows[0].n,
        (await readdir(dir)).length,
      )
    },
  )
})
