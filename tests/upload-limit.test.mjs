import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { GiB, MiB } from '@orbit/contracts'
import { hashPassword } from '../apps/api/src/password.ts'
import { login } from './pi-session.mjs'

delete process.env.ORBIT_FILE_MB
delete process.env.ORBIT_PROJECT_MB
const { fixture } = await import('./fixture.mjs')
const { client, file } = await import('./agent-client.mjs')

test('upload limits follow the project quota and apply to new uploads only', async (t) => {
  const password = randomUUID()
  process.env.ORBIT_ADMIN_PASSWORD_HASH = await hashPassword(password)
  process.env.NODE_ENV = 'test'
  process.env.PI_FORCE_OFF = '1'
  const dir = await mkdtemp(join(tmpdir(), 'orbit-upload-limit-'))
  process.env.ORBIT_UPLOADS = dir
  const f = await fixture()
  t.after(async () => {
    await f.cleanup()
    await rm(dir, { force: true, recursive: true })
  })
  const admin = await login(f, { name: 'admin', password })
  const owner = await login(f, { name: 'uploader', password: randomUUID() }, 'register')
  const manager = await login(f, { name: 'manager', password: randomUUID() }, 'register')
  const p = (await owner('/projects', { name: 'Media' })).id
  const other = (await owner('/projects', { name: 'Separate project' })).id
  const root = '/projects/' + p
  const files = root + '/files'
  const activity = root + '/activity'
  const path = root + '/upload-limit'
  const initial = await owner(activity)
  assert.equal(initial.defaultUploadMiB, 512)
  assert.equal(initial.uploadLimitMiB, null)
  assert.equal((await owner(files)).maxBytes, 512 * MiB)
  const change = { expectedMiB: null, limitMiB: 1 }
  await admin(activity, undefined, 404)
  await admin(path, change, 404)
  await manager('/projects/join', await owner(root + '/invites', {}))
  await manager(activity, undefined, 403)
  await manager(path, change, 403)
  const uid = (await manager('/me')).user.id
  await owner(root + '/members/' + uid + '/role', { role: 'admin', version: 1 }, 200, 'PATCH')
  for (const limitMiB of [0, -1, 1.5, '1', initial.quota / MiB + 1])
    await owner(path, { expectedMiB: null, limitMiB }, 400)
  await owner(path, { limitMiB: 1 }, 400)
  await owner(path, { expectedMiB: null }, 400)
  await owner(path, { ...change, expectedMiB: '1' }, 400)
  await owner(path, { ...change, quota: initial.quota }, 400)

  // The upper bound tracks an expanded quota, independently of the deployment default.
  const storage = '/admin/ops' + root + '/storage'
  const expansion = { expectedQuota: initial.quota, limitGB: initial.quota / GiB + 1 }
  await owner(storage, expansion, 403)
  const { quota } = await admin(storage, expansion)
  const upper = quota / MiB
  const maximum = { expectedMiB: null, limitMiB: upper }
  await f.db.query('UPDATE sessions SET reauthenticated=NULL WHERE uid=$1', [uid])
  assert.deepEqual(await manager(path, maximum), { uploadLimitMiB: upper })
  await owner(path, change, 409)
  const updated = await manager(activity)
  assert.equal(updated.uploadLimitMiB, upper)
  assert.equal(updated.events[0].action, '调整单文件上限')
  assert.equal(updated.events[0].actor, uid)
  assert.equal(updated.events[0].target, p)
  assert.equal((await owner(files)).maxBytes, quota)

  const sample = Buffer.alloc(MiB + 1, 42)
  const form = (name, buffer = sample) => file({ name, buffer, mimeType: 'application/octet-stream' })
  const upload = async (body, status = 200) => {
    const r = await fetch(f.address + '/api' + files + '/upload?key=' + randomUUID(), {
      method: 'POST',
      headers: { cookie: owner.cookie, origin: f.address, 'x-orbit': '1' },
      body,
    })
    assert.equal(r.status, status)
    return r.json()
  }
  const original = await upload(form('original.bin'))
  const before = await owner(root + '/sync')
  assert.equal(before.files.maxBytes, quota)
  assert.deepEqual(await owner(path, { expectedMiB: upper, limitMiB: 1 }), { uploadLimitMiB: 1 })
  const delta = await owner(root + '/sync?cursor=' + before.cursor)
  assert.equal(delta.base, before.cursor)
  assert.equal(delta.attachments.maxBytes, MiB)
  assert.equal((await owner(files)).maxBytes, MiB)
  assert.equal((await owner('/projects/' + other + '/files')).maxBytes, 512 * MiB)
  const download = await fetch(f.address + '/api' + files + '/' + original.id + '/content', {
    headers: { cookie: owner.cookie },
  })
  assert.equal(download.status, 200)
  assert.ok(Buffer.from(await download.arrayBuffer()).equals(sample))

  await upload(form('exact.bin', sample.subarray(0, MiB)))
  await upload(form('over.bin'), 413)
  const grant = await owner(root + '/agents', {
    name: 'Delivery',
    preset: 'work',
    extras: ['files:read', 'files:revise'],
  })
  const agent = client(f, grant.token)
  assert.equal((await agent.init()).project.maxFileBytes, MiB)
  await agent('/files', form('new.bin'), 413)
  const revise = '/files/' + original.id + '/versions?base=' + original.version
  await agent(revise, form('original.bin'), 413)
  assert.equal((await owner(files)).entries.length, 2)
  assert.equal((await readdir(dir)).length, 2)

  assert.deepEqual(await manager(path, { expectedMiB: 1, limitMiB: null }), { uploadLimitMiB: null })
  const reset = await owner(activity)
  assert.equal(reset.uploadLimitMiB, null)
  assert.equal(reset.quota, quota)
  assert.equal((await owner(files)).maxBytes, 512 * MiB)
  assert.equal((await owner(root + '/sync')).files.maxBytes, 512 * MiB)
  assert.equal((await agent('/api/v1/projects')).items[0].maxFileBytes, 512 * MiB)
  await upload(form('over.bin'))
  const revision = await agent(revise, form('original.bin'))
  assert.equal(revision.number, 2)

  const { version } = (await owner(root + '/board')).project
  await owner(root + '/archive', { version })
  await manager(path, change, 409)
  assert.equal((await owner(activity)).uploadLimitMiB, null)

  // Exercise byte counts beyond PostgreSQL int4 without allocating a multi-GiB test file.
  const bytes = 2 * GiB + 1
  await f.db.query('UPDATE file_versions SET bytes=$1 WHERE id=$2', [bytes, revision.versionId])
  assert.equal((await owner(files)).entries.find((item) => item.id === original.id).bytes, bytes)
  const history = await owner(files + '/' + original.id + '/versions')
  assert.equal(history.versions[0].bytes, bytes)
})
