import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import Fastify from 'fastify'
import { releaseNames } from '@orbit/contracts'
import { digest } from '../apps/api/src/db.ts'
import { downloads } from '../apps/api/src/downloads.ts'
const { version } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
const names = releaseNames(version)

test('the public catalog serves only explicitly published, matching packages and supports resuming', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'orbit-release-'))
  const app = Fastify()
  t.after(async () => {
    await app.close()
    await rm(dir, { recursive: true, force: true })
  })
  async function save(name, body, sum = digest(body)) {
    await writeFile(join(dir, name), body)
    await writeFile(join(dir, name + '.sha256'), sum + '  ' + name + '\n')
  }
  const data = '0123456789'
  assert.deepEqual(names, {
    desktop: 'Orbit-' + version + '-win-x64.zip',
    windows: 'Orbit-' + version + '-cli-win-x64.zip',
    linux: 'Orbit-' + version + '-cli-linux-x64.tar.gz',
  })
  const obsolete = ['.msi', '-setup.exe'].map((suffix) => 'Orbit-' + version + '-win-x64' + suffix)
  for (const file of obsolete) await save(file, 'historical installer')
  await save(names.desktop, data)
  await save(names.windows, 'damaged', digest('intact'))
  await save(names.linux, 'archive')
  await save('private.env', 'do-not-publish')
  await save('Orbit-0.0.1-cli-win-x64.zip', 'previous')
  await downloads(app, dir)
  const get = (name, headers = {}, method = 'GET') =>
    app.inject({ url: '/downloads/' + name, headers, method })
  const manifest = await get('manifest.json')
  assert.deepEqual(manifest.json(), {
    version,
    packages: {
      desktop: { bytes: 10, sha256: digest(data) },
      linux: { bytes: 7, sha256: digest('archive') },
    },
  })
  for (const file of [
    'private.env',
    ...obsolete.flatMap((file) => [file, file + '.sha256']),
    'Orbit-0.0.1-cli-win-x64.zip',
    names.windows,
    names.windows + '.sha256',
    'manifest.json.bak',
  ])
    assert.equal((await get(file)).statusCode, 404)
  const head = await get(names.desktop, {}, 'HEAD')
  assert.equal(head.statusCode, 200)
  assert.equal(head.body, '')
  assert.equal(Number(head.headers['content-length']), 10)
  assert.equal(head.headers['content-disposition'], 'attachment; filename="' + names.desktop + '"')
  assert.equal(head.headers['x-orbit-sha256'], digest(data))
  assert.equal((await get(names.desktop)).body, data)
  assert.equal((await get(names.desktop + '.sha256')).body, digest(data) + '  ' + names.desktop + '\n')
  const part = await get(names.desktop, { range: 'bytes=4-', 'if-range': head.headers.etag })
  assert.equal(part.statusCode, 206)
  assert.equal(part.body, '456789')
  assert.equal(part.headers['content-range'], 'bytes 4-9/10')
  assert.equal((await get(names.desktop, { range: 'bytes=4-', 'if-range': '"other"' })).statusCode, 200)
  assert.equal((await get(names.desktop, { range: 'bytes=10-' })).statusCode, 416)
  await writeFile(join(dir, names.linux), 'broken')
  assert.equal((await get(names.linux)).statusCode, 404)
})
test('self-hosted cloud works with no local clients', async (t) => {
  const app = Fastify()
  t.after(() => app.close())
  await downloads(app, '')
  const manifest = await app.inject({ url: '/downloads/manifest.json' })
  assert.deepEqual(manifest.json(), { version, packages: {} })
  assert.equal((await app.inject({ url: '/downloads/' + names.desktop })).statusCode, 404)
})
