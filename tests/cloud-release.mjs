import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join, dirname } from 'node:path'
import { createServer } from 'node:net'
import { once } from 'node:events'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { releaseNames } from '@orbit/contracts'

const exec = promisify(execFile)
const root = fileURLToPath(new URL('../', import.meta.url))
const { version } = JSON.parse(await readFile(join(root, 'package.json')))
const archive = join(root, 'dist', 'Orbit-' + version + '-cloud.tar.gz')
const prebuilt = process.env.ORBIT_PREBUILT_DIR
const previousImage = process.env.ORBIT_PREVIOUS_IMAGE

async function port() {
  const net = createServer()
  net.listen(0, '127.0.0.1')
  await once(net, 'listening')
  const address = net.address()
  net.close()
  await once(net, 'close')
  return address.port
}

test(
  prebuilt
    ? 'prebuilt cloud starts without a build or pull and restores a verified backup on new volumes'
    : 'cloud archive builds in isolation, and a fresh volume restores from its verified backup',
  {
    timeout: 720000,
  },
  async (t) => {
    const sum = createHash('sha256')
      .update(await readFile(archive))
      .digest('hex')
    assert.equal((await readFile(archive + '.sha256', 'utf8')).split(' ')[0], sum)
    const { stdout: contents } = await exec('tar', ['-tzf', archive])
    assert.doesNotMatch(
      contents,
      /(?:^|\/)(?:\.env(?:$|\.local)|\.local|dist|node_modules|\.git|.*\.(?:key|pem|dump|pfx|exe|msi))($|\/)/im,
    )
    for (const file of [
      'LICENSE',
      'THIRD_PARTY_NOTICES.md',
      'THIRD_PARTY_NOTICES.en.md',
      'deploy/notices.mjs',
    ]) {
      assert.ok(contents.split(/\r?\n/).includes(file), file)
    }
    assert.ok(!contents.includes('..'))
    assert.match(contents, /apps\/api\/sql\/024_desktop_sync\.sql/)
    assert.match(contents, /apps\/api\/sql\/025_project_trash\.sql/)
    assert.match(contents, /apps\/api\/sql\/026_project_discussion\.sql/)
    assert.match(contents, /apps\/api\/sql\/027_device_login\.sql/)
    assert.match(contents, /apps\/api\/sql\/028_direct_messages\.sql/)
    assert.match(contents, /apps\/api\/sql\/029_personal_materials\.sql/)
    assert.match(contents, /apps\/api\/sql\/030_project_upload_limit\.sql/)
    const scratch = join(root, '.local')
    await mkdir(scratch, { recursive: true })
    const dir = await mkdtemp(join(scratch, 'cloud-test-'))
    const id = randomBytes(6).toString('hex')
    const first = 'orbit-check-' + id
    const second = 'orbit-restore-' + id
    const image = first + '-app:latest'
    const ports = new Map()
    const address = (project) => 'http://127.0.0.1:' + ports.get(project)
    const compose = async (project, ...args) => {
      assert.ok(project === first || project === second)
      const env = {
        ...process.env,
        COMPOSE_PROJECT_NAME: project,
        ORBIT_HOST: '127.0.0.1',
        ORBIT_PORT: ports.get(project) ?? '',
        ORBIT_ORIGIN: ports.has(project) ? address(project) : '',
        ORBIT_TRUST_PROXY: '',
        ORBIT_FILE_MB: '',
        ORBIT_PROJECT_MB: '5120',
        PI_MODE: 'off',
        PI_FORCE_OFF: '1',
        COMPOSE_PROFILES: '',
        COMPOSE_ENV_FILES: '',
      }
      const overrides = !prebuilt && project === second ? ['-f', 'restored.yaml'] : []
      const { stdout } = await exec(
        'docker',
        ['compose', '-p', project, '-f', 'compose.yaml', ...overrides, ...args],
        {
          env,
          cwd: dir,
          windowsHide: true,
          timeout: 480000,
          maxBuffer: 8 * 1024 ** 2,
        },
      )
      return stdout
    }
    let cleanup,
      configured = false,
      backedUp = false
    t.after(async () => {
      // Only the two randomly named test stacks created above use these volumes.
      try {
        // A Docker Engine on Linux writes private backups as root. Return only
        // this disposable bind mount to the caller before removing the fixture.
        if (backedUp && process.getuid?.())
          await compose(
            first,
            'run',
            '--rm',
            '--no-deps',
            '--entrypoint',
            'chown',
            'backup',
            '-R',
            process.getuid() + ':' + process.getgid(),
            '/backups',
          )
        if (configured)
          for (const stack of [second, first])
            await compose(stack, 'down', '--volumes', '--timeout', '20')
        await cleanup?.()
      } finally {
        assert.equal(dirname(dir), scratch)
        await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 })
      }
    })
    if (prebuilt) {
      const { loadKit } = await import('./prebuilt-release.mjs')
      cleanup = await loadKit(prebuilt, dir, version, archive, sum)
    } else {
      await exec('tar', ['-xzf', archive, '-C', dir])
      await writeFile(join(dir, 'restored.yaml'), 'services:\n  app:\n    image: ' + image + '\n')
      cleanup = () => exec('docker', ['image', 'rm', image]).catch(() => {})
    }
    configured = true
    await compose(first, 'config', '--quiet')
    const publisher = join(dir, '.local', 'releases')
    await mkdir(publisher, { recursive: true })
    await mkdir(join(dir, '.local', 'backups'))
    const pack = releaseNames(version).linux
    const sample = randomBytes(2048)
    const sha256 = createHash('sha256').update(sample).digest('hex')
    await writeFile(join(publisher, pack), sample)
    await writeFile(join(publisher, pack + '.sha256'), sha256 + '  ' + pack + '\n')
    if (!prebuilt) await compose(first, 'build', 'app')
    const up = async (project, ...options) => {
      // A port picked before the build or restore can be reused while Docker is busy.
      // Keep the same origin when replacing the app within an existing stack.
      if (!ports.has(project)) ports.set(project, String(await port()))
      await compose(project, ...options, 'up', '-d', '--wait', '--no-build', '--pull', 'never')
    }
    const credentials = { name: 'test_' + id, password: randomUUID() }
    async function site(stack, op, account = credentials) {
      const base = address(stack)
      const headers = { origin: base, 'x-orbit': '1', 'x-orbit-tab': randomUUID() }
      const send = async (path, body, extra) => {
        const multipart = body instanceof FormData
        const result = await fetch(base + path, {
          method: body === undefined ? 'GET' : 'POST',
          headers: {
            ...headers,
            ...(body && !multipart && { 'content-type': 'application/json' }),
            ...extra,
          },
          body: multipart ? body : JSON.stringify(body),
          signal: AbortSignal.timeout(25000),
        })
        assert.equal(result.status, 200, path + ' ' + result.status)
        return result
      }
      assert.deepEqual(await (await send('/healthz')).json(), { ok: true })
      assert.match(await (await send('/')).text(), /Orbit/i)
      assert.equal((await fetch(base + '/api/me')).status, 401)
      const auth = await send('/api/auth/' + op, account)
      headers.cookie = auth.headers.get('set-cookie').split(';')[0]
      const api = async (path, body) => (await send('/api' + path, body)).json()
      return { api, send }
    }
    const ledger = async () =>
      (
        await compose(
          first,
          'exec',
          '-T',
          'db',
          'psql',
          '-U',
          'orbit',
          '-d',
          'orbit',
          '-Atc',
          'SELECT name,digest,applied FROM migrations ORDER BY name',
        )
      ).trim()
    if (previousImage) {
      assert.match(previousImage, /^[a-z0-9][\w./:-]+$/)
      await writeFile(
        join(dir, 'previous.yaml'),
        'services:\n  app:\n    image: ' + previousImage + '\n',
      )
      await up(first, '-f', 'previous.yaml')
      const legacy = { name: 'upgrade_' + id, password: randomUUID() }
      const old = await site(first, 'register', legacy)
      const prior = await old.api('/projects', { name: '升级前的项目' })
      const base = '/projects/' + prior.id
      const data = new FormData()
      data.append('file', new Blob([sample]), 'previous.bin')
      const saved = await old.api(base + '/files/upload?key=' + randomUUID(), data)
      const before = await ledger()
      assert.ok(before.length)
      await compose(first, 'stop', 'app')
      await up(first)
      assert.ok((await ledger()).startsWith(before))
      const next = await site(first, 'login', legacy)
      assert.ok((await next.api('/me')).projects.some((p) => p.id === prior.id))
      const response = await next.send(
        '/api' + base + '/files/' + saved.id + '/content?mode=download&version=' + saved.version,
      )
      assert.deepEqual(Buffer.from(await response.arrayBuffer()), sample)
      console.log('Upgraded existing volumes with unchanged migration ledger, membership and file bytes')
    } else {
      await up(first)
    }
    const webNotice = await fetch(address(first) + '/THIRD-PARTY-NOTICES.txt')
    assert.equal(webNotice.status, 200)
    assert.match(await webNotice.text(), /@fontsource-variable\/inter@/)
    for (const file of ['AGENT.md', 'AGENT.en.md']) {
      const guide = await fetch(address(first) + '/' + file)
      assert.equal(guide.status, 200)
      assert.match(guide.headers.get('content-type'), /^text\/markdown/)
      const body = await guide.text()
      assert.ok(body.includes(address(first) + '/openapi.json'))
      assert.ok(body.includes(file === 'AGENT.md' ? '](AGENT.en.md)' : '](AGENT.md)'))
    }
    const a = await site(first, 'register')
    const project = (await a.api('/projects', { name: '跨服务器迁移验证' })).id
    const path = '/projects/' + project
    for (const route of ['/download', '/device'])
      assert.match(await (await fetch(address(first) + route)).text(), /Orbit/i)
    const releases = await (await fetch(address(first) + '/downloads/manifest.json')).json()
    assert.deepEqual(releases, { version, packages: { linux: { bytes: sample.length, sha256 } } })
    const binary = await fetch(address(first) + '/downloads/' + pack, {
      headers: { range: 'bytes=512-' },
    })
    assert.equal(binary.status, 206)
    assert.deepEqual(Buffer.from(await binary.arrayBuffer()), sample.subarray(512))
    async function pendingLogin() {
      const start = await fetch(address(first) + '/api/device/code', {
        method: 'POST',
        body: new URLSearchParams({ client_id: 'orbit-cli' }),
      })
      assert.equal(start.status, 200)
      const challenge = await start.json()
      const { id } = await a.api('/device/inspect', { user_code: challenge.user_code })
      const { user } = await a.api('/me')
      await a.api('/device/decision', {
        id,
        user_code: challenge.user_code,
        approve: true,
        membership: String(user.id),
        project,
        name: '部署检查',
        preset: 'read',
        days: 1,
        expectedManage: true,
      })
      return challenge.device_code
    }
    const device = await pendingLogin()
    await new Promise((resolve) => setTimeout(resolve, 3100))
    const receipt = await fetch(address(first) + '/api/device/token', {
      method: 'POST',
      body: new URLSearchParams({
        client_id: 'orbit-cli',
        device_code: device,
        grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
      }),
    })
    assert.equal(receipt.status, 200)
    const { access_token } = await receipt.json()
    assert.ok(/^orb_[a-zA-Z0-9_-]{43}$/.test(access_token))
    await pendingLogin()
    const pending = async (stack) =>
      (
        await compose(
          stack,
          'exec',
          '-T',
          'db',
          'psql',
          '-U',
          'orbit',
          '-d',
          'orbit',
          '-Atc',
          'SELECT count(*) FROM device_authorizations',
        )
      ).trim()
    assert.equal(await pending(first), '1')
    const copy = await a.api(path + '/sync')
    assert.equal(copy.files.maxBytes, 512 * 1024 ** 2)
    await a.api(path + '/upload-limit', { expectedMiB: null, limitMiB: 1024 })
    const filename = '样本 迁移.tar.gz'
    const bytes = randomBytes(512 * 1024)
    const form = new FormData()
    form.append('file', new Blob([bytes]), filename)
    const key = randomUUID()
    const file = await a.api(path + '/files/upload?key=' + key, form)
    const delta = await a.api(path + '/sync?cursor=' + copy.cursor)
    assert.equal(delta.base, copy.cursor)
    assert.equal(delta.attachments.maxBytes, 1024 ** 3)
    assert.equal(delta.files.put[0].name, filename)
    const content =
      '/api' + path + '/files/' + file.id + '/content?mode=download&version=' + file.version
    const checkFile = async ({ send }) => {
      const result = await send(content)
      assert.ok(result.headers.get('content-disposition').includes(encodeURIComponent(filename)))
      assert.equal(result.headers.get('x-content-type-options'), 'nosniff')
      assert.equal(
        result.headers.get('x-orbit-sha256'),
        createHash('sha256').update(bytes).digest('hex'),
      )
      assert.ok(Buffer.from(await result.arrayBuffer()).equals(bytes))
    }
    await checkFile(a)
    const collaborator = { name: 'peer_' + id, password: randomUUID() }
    const peer = await site(first, 'register', collaborator)
    await peer.api('/projects/join', { code: (await a.api(path + '/invites', {})).code })
    const room = path + '/messages'
    const input = {
      key: randomUUID(),
      body: '@' + collaborator.name + ' 请核对迁移文件',
      refs: [{ kind: 'file', id: file.id }],
    }
    const post = await a.api(room, input)
    await peer.api(room + '/read', { through: post.id })
    const reply = await peer.api(room, { key: randomUUID(), body: '已核对', reply: post.id })
    const ownerId = (await a.api('/me')).user.id
    const peerId = (await peer.api('/me')).user.id
    assert.deepEqual(await peer.api('/direct'), { items: [] })
    await a.api('/friends/requests', { name: collaborator.name })
    await peer.api('/friends/requests/' + (await peer.api('/friends')).incoming[0].id + '/accept', {})
    const privatePost = { key: randomUUID(), body: '稍晚在书店碰面' }
    const seen = await a.api('/direct/' + peerId, privatePost)
    await peer.api('/direct/' + ownerId + '/read', { through: seen.id })
    const unread = await a.api('/direct/' + peerId, { key: randomUUID(), body: '我带上昨天的样书' })
    assert.equal((await peer.api('/me/materials')).items[0].title, filename)
    const updated = await a.api(path + '/sync?cursor=' + delta.cursor)
    assert.ok(
      !JSON.stringify(updated).includes(privatePost.body),
      'private bodies must stay out of project sync',
    )
    console.log('Fresh deployment, login, arbitrary file and incremental cursor verified')
    const migrated = await ledger()
    assert.ok(migrated.includes('029_personal_materials.sql'))
    assert.ok(migrated.includes('030_project_upload_limit.sql'))
    await compose(
      first,
      'up',
      '-d',
      '--force-recreate',
      '--no-deps',
      '--no-build',
      '--pull',
      'never',
      '--wait',
      'app',
    )
    assert.equal(await ledger(), migrated)
    await checkFile(a)
    console.log('In-place app replacement preserved the migration ledger and active file version')
    await compose(first, 'stop', 'app')
    backedUp = true
    await compose(first, 'run', '--no-deps', '--rm', 'backup')
    const backups = await readdir(join(dir, '.local', 'backups'))
    assert.equal(backups.length, 1)
    assert.match(backups[0], /^orbit-\w+-\w+$/)
    await compose(second, 'run', '--no-deps', '--rm', 'restore', backups[0])
    await up(second)
    const b = await site(second, 'login')
    assert.equal(await pending(second), '0')
    const grants = await b.api(path + '/agents')
    assert.equal(grants.grants.length, 1)
    assert.deepEqual(grants.grants[0].scopes, ['tasks:read'])
    const identity = await fetch(address(second) + '/api/v1/me', {
      headers: { authorization: 'Bearer ' + access_token },
    })
    assert.equal(identity.status, 200)
    assert.equal((await identity.json()).project.id, project)
    console.log(
      'Read-only download mount, ranges, preserved grant and discarded device challenge verified',
    )
    const unchanged = await b.api(path + '/sync?cursor=' + updated.cursor)
    assert.equal(unchanged.base, updated.cursor)
    assert.ok(!unchanged.files && !unchanged.tasks)
    await checkFile(b)
    assert.equal((await b.api(path + '/files')).maxBytes, 1024 ** 3)
    const restored = await site(second, 'login', collaborator)
    assert.deepEqual(
      (await restored.api('/friends')).friends.map((user) => user.id),
      [ownerId],
    )
    const [other] = (await restored.api('/direct')).items
    assert.equal(other.unread, 1)
    assert.equal(other.readThrough, seen.id)
    assert.equal(other.latestUnread, unread.id)
    assert.deepEqual((await restored.api('/direct/' + ownerId)).items, [seen, unread])
    assert.equal((await b.api('/direct/' + peerId, privatePost)).id, seen.id)
    const after = await restored.api('/direct/' + ownerId, { key: randomUUID(), body: '迁移后收到' })
    assert.ok(after.id > unread.id)
    assert.equal((await b.api('/direct')).items[0].unread, 1)
    assert.equal((await restored.api('/me/materials')).items[0].id, file.id)
    console.log(
      'Friend consent, private history, receipts, idempotent resend and recent material verified',
    )
    assert.equal((await b.api(room, input)).id, post.id)
    const history = await restored.api(room)
    assert.deepEqual(
      history.items.map((m) => m.id),
      [post.id, reply.id],
    )
    assert.equal(history.items[0].refs[0].name, filename)
    assert.equal(history.items[1].reply.body, input.body)
    assert.equal(history.readThrough, post.id)
    assert.equal((await restored.api('/messages/mentions')).items[0].read, true)
    assert.equal((await b.api('/messages')).items[0].unread, 1)
    const followup = await b.api(room, { key: randomUUID(), body: '迁移完成' })
    assert.ok(followup.id > reply.id)
    assert.ok(BigInt((await b.api(room)).revision) > BigInt(history.revision))
    console.log(
      'Restored discussion, attachment, read position, mention, retry and new revision verified',
    )
    const retry = await b.api(path + '/files/upload?key=' + key, form)
    assert.equal(retry.version, file.version)
    assert.equal((await b.api(path + '/files')).entries.length, 1)
    console.log(
      'Backup, new volumes, account, cursor, file digest, filename and idempotent retry verified',
    )
  },
)
