import assert from 'node:assert/strict'
import { test } from 'node:test'
import { randomUUID } from 'node:crypto'
import { createCanvas, loadImage } from '@napi-rs/canvas'
import { fixture } from './fixture.mjs'
import { login } from './pi-session.mjs'

test('login handles, visible names, and project-scoped personal profiles', async (t) => {
  const f = await fixture()
  t.after(() => f.cleanup())
  const key = randomUUID()
  const a = await login(f, { name: 'Lin_01', nickname: '小林', password: key }, 'register')
  const owner = (await a('/me')).user
  const b = await login(f, { name: 'tea', nickname: '小林', password: randomUUID() }, 'register')
  const peer = (await b('/me')).user
  const outside = await login(f, { name: 'Z' + 'a'.repeat(23), password: randomUUID() }, 'register')
  const path = '/profiles/' + owner.id
  const url = (v) => '/api' + path + '/avatar?v=' + v
  const photo = (api, version) =>
    f.inject({ method: 'GET', url: url(version), headers: { cookie: api.cookie } })
  await t.test(
    'strict new handles and unique case-insensitive login, Unicode display names and duplicate names',
    async () => {
      for (const name of ['中文姓名', 'ab', '_dev', '4ever', 's.a', 'a-b', 'one two', 'a'.repeat(25)]) {
        await b('/auth/register', { name, password: randomUUID() }, 400)
      }
      for (const nickname of ['   ', '\u200b', '\u202euser', 'a\nb', '🪐'.repeat(31)])
        await b('/auth/register', { name: 'test_many', nickname, password: randomUUID() }, 400)
      await b('/auth/register', { name: 'LIN_01', password: randomUUID() }, 409)
      await b('/auth/login', { name: '小林', password: key }, 401)
      const session = await login(f, { name: 'lIN_01', password: key })
      assert.equal((await session('/me')).user.id, owner.id)
      assert.equal(owner.nickname, peer.nickname)
      assert.equal((await outside('/me')).user.nickname, 'Z' + 'a'.repeat(23))
      await b(path, null, 404)
      await outside(path, null, 404)
      assert.equal((await f.inject({ url: '/api' + path })).statusCode, 401)
    },
  )
  const P = '/projects/' + (await a('/projects', { name: '共同市集' })).id
  await a('/projects', { name: '不共享的项目' })
  await b('/projects/join', await a(P + '/invites', {}))
  const body = {
    nickname: '👩‍💻'.repeat(30),
    profileVersion: owner.profileVersion,
    signature: '设计与开发\n发布前检查',
  }
  const edit = (data, status = 200) => a('/account/profile', data, status, 'PATCH')
  const image = createCanvas(256, 256)
  const ctx = image.getContext('2d')
  ctx.fillStyle = '#397b85'
  ctx.fillRect(0, 0, 256, 256)
  const avatar = image.toBuffer('image/png').toString('base64')
  await t.test(
    'edits are self-only, versioned, and visible to fellow members without leaking private projects',
    async () => {
      for (const bad of [
        { name: 'rename' },
        { id: peer.id },
        { nickname: '' },
        { signature: 'x'.repeat(141) },
        { avatar: 'https://invalid.example' },
        { avatar: Buffer.from('not an image').toString('base64') },
        { avatar: createCanvas(1000, 1).toBuffer('image/png').toString('base64') },
      ]) {
        await edit({ ...body, ...bad }, 400)
      }
      const saved = await edit({ ...body, avatar })
      assert.equal(saved.name, owner.name)
      assert.equal(saved.hasAvatar, true)
      assert.equal(saved.nickname, body.nickname)
      await edit(body, 409)
      const seen = await b(path)
      assert.deepEqual(
        Object.keys(seen).sort(),
        ['id', 'name', 'nickname', 'signature', 'projects', 'profileVersion', 'hasAvatar'].sort(),
      )
      assert.deepEqual(
        seen.projects.map((r) => r.name),
        ['共同市集'],
      )
      assert.equal(seen.signature, body.signature)
      assert.equal((await a(path)).projects.length, 2)
      const read = await photo(b, saved.profileVersion)
      assert.equal(read.headers['content-type'], 'image/webp')
      assert.equal(read.headers['cache-control'], 'no-store')
      assert.equal((await loadImage(read.rawPayload)).width, 256)
      assert.equal((await photo(outside, saved.profileVersion)).statusCode, 404)
      await outside(path, null, 404)
      const roster = (await b(P + '/board')).members
      assert.ok(roster.some((m) => m.nickname === body.nickname && m.hasAvatar))
      assert.ok(roster.every((m) => !('avatar' in m) && !('signature' in m)))
      const events = (await f.db.query("select * from platform_audit where action='编辑个人资料'")).rows
      assert.ok(events.length >= 2)
      for (const item of [avatar.slice(0, 45), body.signature, body.nickname])
        assert.ok(!JSON.stringify(events).includes(item))
    },
  )
  await t.test(
    'concurrent updates cannot replace one another and photos are revoked with membership',
    async () => {
      const saved = await b(path)
      const res = await Promise.all(
        ['小林', 'Lin'].map((nickname) =>
          edit({ ...body, profileVersion: saved.profileVersion, nickname }, [200, 409]),
        ),
      )
      assert.equal(res.filter((row) => row.profileVersion).length, 1)
      const current = await a(path)
      assert.equal(current.profileVersion, saved.profileVersion + 1)
      assert.ok(current.hasAvatar)
      assert.equal((await photo(b, saved.profileVersion)).statusCode, 404)
      const target = await b(P + '/members/' + peer.id + '/handoff')
      await b(P + '/leave', {
        tasks: [],
        version: target.target.version,
        projectVersion: target.projectVersion,
      })
      await b(path, null, 404)
      assert.equal((await photo(b, current.profileVersion)).statusCode, 404)
      assert.equal((await photo(a, current.profileVersion)).statusCode, 200)
      await f.restart()
      const fresh = await login(f, { name: owner.name, password: key })
      assert.equal((await fresh(path)).signature, body.signature)
      assert.equal((await photo(fresh, current.profileVersion)).statusCode, 200)
      const cleared = await fresh(
        '/account/profile',
        { profileVersion: current.profileVersion, nickname: '小林', signature: '', avatar: null },
        200,
        'PATCH',
      )
      assert.equal(cleared.hasAvatar, false)
      assert.equal((await photo(fresh, cleared.profileVersion)).statusCode, 404)
    },
  )
})
