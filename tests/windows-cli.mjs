import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { randomUUID, randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import * as Y from 'yjs'
import { login, room } from './pi-session.mjs'
import { plan } from './files-samples.mjs'

const exe = resolve(
  process.env.ORBIT_CLI_EXE ||
    fileURLToPath(
      new URL('../clients/windows/Cli/bin/Release/net10.0/win-x64/publish/orbit.exe', import.meta.url),
    ),
)
const temporary = async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'orbit-cli-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}

// Run the distributed apphost directly. No shell or credentials in argv, diagnostics or snapshots.
function cli(cwd, url = '', token = '') {
  return async (args, expected = 0, input = '') => {
    const options = {
      cwd,
      windowsHide: true,
      timeout: 25000,
      encoding: 'utf8',
      env: { ...process.env, ORBIT_URL: url, ORBIT_API_TOKEN: token },
    }
    const result = await new Promise((done, reject) => {
      const child = execFile(exe, args.map(String), options, (err, out, stderr) =>
        done({ exit: err ? err.code : 0, out, stderr }),
      )
      child.stdin.on('error', (err) => {
        if (err.code !== 'EPIPE') reject(err)
      })
      child.stdin.end(input)
    })
    assert.ok(
      !token || (!result.out.includes(token) && !result.stderr.includes(token)),
      'credential in CLI output',
    )
    assert.ok(typeof result.exit === 'number', 'CLI launch failed. Check ORBIT_CLI_EXE and runtime.')
    assert.equal(result.stderr, '')
    assert.equal(result.out.trim().split(/\r?\n/).length, 1, 'expected one JSON line')
    const value = JSON.parse(result.out)
    assert.ok(
      [expected].flat().includes(result.exit),
      args[0] +
        ' exit ' +
        result.exit +
        ' ' +
        (value.error?.code ?? '') +
        ' ' +
        (value.error?.message ?? ''),
    )
    assert.equal(value.ok, result.exit === 0)
    if (value.ok) assert.ok(value.data)
    else assert.ok(value.error.code && value.error.message)
    return value
  }
}

test('orbit validates options, credentials and service origins before connecting', async (t) => {
  const dir = await temporary(t)
  const run = cli(dir)
  assert.match((await run(['--version', '--json'])).data.version, /^\d+\.\d+\.\d+/)
  const help = (await run(['--json', '--help'])).data.help
  assert.match(help, /file download/)
  assert.doesNotMatch(help, /\p{Script=Han}/u)
  assert.match((await run(['invalid'], 2)).error.message, /Check command/)
  for (const args of [
    ['me', '--token', 'unsupported-option'],
    ['me', '--url', 'https://orbit.example'],
    ['task', 'submit', 1, '--version', 2, '--file', '5'],
    ['task', 'assign', 2, '--version', 3],
    ['task', 'start', 1, '--version', 1, '--version', 2],
    ['task', 'comment', 3, '--body', 'x', '--key', 'has space'],
    ['file', 'revise', 5, 'path'],
    ['file', 'download', '../2'],
    ['file', 'upload', 'unexpected', 'arguments'],
    ['inbox', '--limit', 51],
  ])
    assert.equal((await run(args, 2)).error.code, 'USAGE')
  for (const url of [
    '',
    'http://orbit.example',
    'http://localhost.example',
    'http://192.0.2.3:9000',
    'https://user@orbit.example',
    'https://orbit.example/p/other',
    'https://orbit.example/../',
    'https://orbit.example?bad',
    'https://orbit.example#bad',
    'file:///tmp',
  ])
    await cli(dir, url)(['me'], 2)
  for (const url of [
    'http://127.0.0.1:4380',
    'http://[::1]:4380',
    'http://localhost',
    'https://orbit.example/',
  ])
    await cli(dir, url)(['me'], 3)
  assert.deepEqual(await readdir(dir), [])
})

test('orbit does not follow untrusted links, carry cookies or leave partial downloads', async (t) => {
  const dir = await temporary(t)
  const token = 'orb_' + randomBytes(32).toString('base64url')
  const calls = []
  let mode = 'redirect'
  const app = createServer((req, res) => {
    const url = req.url
    calls.push({
      url,
      bearer: req.headers.authorization === 'Bearer ' + token,
      cookies: !!req.headers.cookie,
    })
    const json = (value, status = 200) => {
      res.writeHead(status, {
        'content-type': 'application/json',
        'set-cookie': 'session=ignore; Path=/',
      })
      res.end(JSON.stringify(value))
    }
    if (mode === 'redirect') return res.writeHead(307, { location: '/do-not-follow' }).end()
    if (mode === 'limit') return json({ code: 'RATE_LIMITED', retryAfter: 60, message: 'wait' }, 429)
    if (url === '/api/v1/me')
      return json({
        project: {
          id: 1,
          api: (mode === 'cross-site' ? 'https://orbit.example' : address) + '/api/v1/projects/1',
        },
        links: { inbox: 'https://orbit.example/ignored' },
      })
    if (url === '/api/v1/projects/1/inbox') return json({ items: [], echo: token })
    if (url === '/api/v1/projects/1/tasks') return req.resume().on('end', () => res.destroy())
    res.writeHead(200, {
      'content-disposition': "attachment; filename*=UTF-8''" + encodeURIComponent(mode),
      'content-type': 'application/octet-stream',
      'content-length': mode === 'partial' ? '5' : '1',
      connection: 'close',
    })
    res.end('x')
  })
  app.listen(0, '127.0.0.1')
  await once(app, 'listening')
  const address = 'http://127.0.0.1:' + app.address().port
  t.after(() => app.close())
  const run = cli(dir, address, token)
  assert.equal((await run(['me'], 9)).error.code, 'REDIRECT_BLOCKED')
  assert.deepEqual(
    calls.map((c) => c.url),
    ['/api/v1/me'],
  )
  mode = 'cross-site'
  assert.equal((await run(['inbox'], 9)).error.code, 'INVALID_RESPONSE')
  assert.equal(calls.length, 2)
  mode = 'limit'
  assert.equal((await run(['inbox'], 8)).error.retryAfter, 60)
  mode = 'normal'
  assert.equal((await run(['inbox'])).data.echo, '[REDACTED]')
  assert.equal(calls.at(-1).url, '/api/v1/projects/1/inbox')
  const beforeInput = calls.length
  await run(['doc', 'create', '--name', 'test', '--input', '-'], 2, token)
  await run(['doc', 'create', '--name', 'test', '--input', '-'], 2, Buffer.from([0xff]))
  assert.equal(calls.length, beforeInput)
  const dropped = await run(['task', 'create', '--title', 'uncertain'], 8)
  assert.match(dropped.key, /^[\da-f-]{36}$/)
  assert.equal(calls.filter((c) => c.url.endsWith('/tasks')).length, 1)
  const download = ['file', 'download', 1, '--version', 1]
  for (const invalid of ['../escape', 'other\\escape', 'NUL.txt', 'COM1 .bin', 'name:stream', 'name.']) {
    mode = invalid
    assert.equal((await run(download, 7)).error.code, 'UNSAFE_NAME')
  }
  mode = 'partial'
  await run(download, 8)
  assert.deepEqual(await readdir(dir), [])
  assert.ok(calls.every((c) => c.bearer && !c.cookies))
})

async function isolatedService(t, dir, maxMiB = 64) {
  process.env.ORBIT_UPLOADS = join(dir, 'server')
  process.env.ORBIT_FILE_MB = String(maxMiB)
  process.env.NODE_ENV = 'test'
  process.env.PI_FORCE_OFF = '1'
  delete process.env.ORBIT_ADMIN_PASSWORD_HASH
  const { fixture } = await import('./fixture.mjs')
  const f = await fixture()
  t.after(() => f.cleanup())
  return f
}

test('Windows executable and web users share one project, versions and task workflow', async (t) => {
  const dir = await temporary(t)
  const uploads = join(dir, 'server')
  // The generated PDF embeds system fonts, so its size varies across Windows installations.
  const pdf = plan()
  const maxMiB = Math.max(2, Math.ceil(pdf.buffer.length / (1024 * 1024)))
  const f = await isolatedService(t, dir, maxMiB)
  const register = (name) => login(f, { name, password: randomUUID() }, 'register')
  const owner = await register('cli_owner')
  const member = await register('cli_worker')
  const p = (await owner('/projects', { name: '协作交付' })).id
  const other = (await owner('/projects', { name: '独立项目' })).id
  const P = '/projects/' + p
  const files = P + '/files'
  await member('/projects/join', await owner(P + '/invites', {}))
  const uid = (await member('/me')).user.id
  const issue = (web, name, preset = 'full') => web(P + '/agents', { name, preset, days: 1 })
  const first = await issue(owner, '协调员')
  const second = await issue(member, '交付助手')
  const third = await issue(member, '待办阅读器', 'read')
  const lead = cli(dir, f.address, first.token)
  const work = cli(dir, f.address, second.token)
  const read = cli(dir, f.address, third.token)

  const webFile = async (path, name, data) => {
    const form = name ? new FormData() : undefined
    if (form) form.append('file', new Blob([data]), name)
    const response = await fetch(f.address + '/api' + files + path, {
      method: form ? 'POST' : 'GET',
      body: form,
      headers: { cookie: owner.cookie, 'x-orbit': '1', origin: f.address },
      redirect: 'error',
    })
    assert.equal(response.status, 200)
    return response
  }
  const upload = async (name, data, query = {}) =>
    (await webFile('/upload?' + new URLSearchParams({ key: randomUUID(), ...query }), name, data)).json()
  const webBytes = async (id, version) =>
    Buffer.from(
      await (await webFile('/' + id + '/content?mode=download&version=' + version)).arrayBuffer(),
    )

  const who = await lead(['me', '--json', '--project', p])
  assert.equal(who.data.project.id, p)
  assert.equal(who.data.agent.id, first.grant.id)
  assert.ok(who.requestId)
  assert.ok(who.data.scopes.includes('tasks:assign'))
  assert.deepEqual(
    (await work(['projects'])).data.items.map((r) => r.id),
    [p],
  )
  assert.equal((await work(['inbox', '--project', other], 4)).error.code, 'PROJECT_MISMATCH')
  assert.equal((await lead(['members', '--q', '@cli_worker'])).data.items[0].id, uid)
  assert.equal((await read(['members'], 4)).error.status, 403)
  assert.equal((await read(['task', 'create', '--title', '只读'], 4)).error.status, 403)
  assert.equal((await lead(['task', 'context', 2147483647], 5)).error.status, 404)
  assert.equal((await work(['file', 'upload', 'missing.file'], 7)).error.code, 'LOCAL_IO')

  // Browser -> CLI. Historical downloads retain the project basename, including punctuation and suffixes.
  const original = '网页 原件 50% +# (甲).tar.gz'
  const raw = randomBytes(200003)
  const source = await upload(original, raw)
  const found = await work(['search', '--kind', 'file', '--q', '50% +#'])
  assert.equal(found.data.items[0].id, source.id)
  assert.equal(found.data.items[0].versionId, source.version)
  assert.equal((await read(['search', '--kind', 'file'])).data.total, 0)
  const download = ['file', 'download', source.id, '--version', source.version, '--dir', '本地 原件']
  assert.equal((await read(download, 4)).error.status, 403)
  const received = (await work(download)).data
  assert.equal(received.path, join(dir, '本地 原件', original))
  assert.equal(received.name, original)
  assert.equal(received.bytes, raw.length)
  assert.deepEqual(await readFile(received.path), raw)
  await writeFile(received.path, '已有修改')
  assert.equal((await work(download, 6)).error.code, 'FILE_EXISTS')
  assert.equal(await readFile(received.path, 'utf8'), '已有修改')
  assert.equal(
    (await work(['file', 'revise', source.id, received.path, '--base', source.version], 4)).error.status,
    403,
  )
  await work(['file', 'text', source.id, '--version', source.version], 9)

  // CLI -> browser. Reuse the exact request after an uncertain result and race two downloads.
  const name = "交付 自定义 📦 '第1版';.odd"
  const initial = randomBytes(1024 * 1024 + 101)
  await writeFile(join(dir, name), initial)
  const folder = (await owner(files + '/folders', { key: randomUUID(), name: '交付目录' })).id
  const key = randomUUID()
  const post = ['file', 'upload', name, '--parent', folder, '--key', key]
  const sent = await work(post)
  const asset = sent.data
  assert.equal(sent.key, key)
  assert.equal(sent.replay, false)
  const again = await work(post)
  assert.equal(again.replay, true)
  assert.deepEqual(again.data, asset)
  assert.equal((await work(post.slice(0, -2), 6)).error.status, 409)
  const list = (await owner(files)).entries.filter((e) => e.parent === folder)
  assert.equal(list.length, 1)
  assert.equal(list[0].name, name)
  assert.equal(list[0].version, asset.versionId)
  assert.deepEqual(await webBytes(asset.id, asset.versionId), initial)
  const latest = ['file', 'download', asset.id, '--dir', '并发']
  const racing = await Promise.all([lead(latest, [0, 6]), work(latest, [0, 6])])
  assert.equal(racing.filter((x) => x.ok).length, 1)
  assert.equal(racing.find((x) => !x.ok).error.code, 'FILE_EXISTS')
  assert.deepEqual(await readdir(join(dir, '并发')), [name])
  assert.deepEqual(await readFile(join(dir, '并发', name)), initial)

  // An intervening web edit must reject stale CLI revisions without leaving a conflict copy.
  const webData = Buffer.from('网页发布的第二版')
  const web = await upload(name, webData, { mode: 'update', target: asset.id, base: asset.versionId })
  const current = Buffer.from('第三版\0包含二进制')
  await writeFile(join(dir, name), current)
  assert.equal((await work(post, 6)).error.status, 409)
  const revise = ['file', 'revise', asset.id, name, '--base']
  const stale = await work([...revise, asset.versionId], 6)
  assert.equal(stale.error.currentVersion, web.version)
  assert.equal(stale.error.refresh, '/api/v1' + files + '/' + asset.id)
  const changed = await work([...revise, web.version])
  const fixed = changed.data
  assert.equal(fixed.number, 3)
  assert.ok((await work([...revise, web.version, '--key', changed.key])).replay)
  assert.deepEqual(await webBytes(asset.id, fixed.versionId), current)
  const history = (await work(['file', 'versions', asset.id, '--limit', 1])).data
  assert.equal(history.total, 3)
  assert.equal(history.versionId, fixed.versionId)
  const old = await work(['file', 'versions', asset.id, '--offset', history.next])
  assert.deepEqual(
    old.data.items.map((x) => x.versionId),
    [web.version, asset.versionId],
  )
  const saved = await work(['file', 'download', asset.id, '--version', web.version, '--dir', '历史'])
  assert.equal(saved.data.name, name)
  assert.deepEqual(await readFile(saved.data.path), webData)
  assert.equal((await owner(files + '/' + asset.id + '/versions')).versions.length, 3)
  assert.ok(!(await readdir(uploads)).some((name) => name.endsWith('.part')))

  const blank = 'Makefile'
  await writeFile(join(dir, blank), '')
  const empty = (await work(['file', 'upload', blank])).data
  const zero = await lead(['file', 'download', empty.id, '--dir', '无扩展名'])
  assert.equal(zero.data.name, blank)
  assert.equal(zero.data.bytes, 0)
  await writeFile(join(dir, '--json'), 'literal')
  const literal = await lead(['file', 'upload', '--', '--json'])
  assert.equal((await webBytes(literal.data.id, literal.data.versionId)).toString(), 'literal')
  await writeFile(join(dir, '超限.data'), Buffer.alloc(maxMiB * 1024 * 1024 + 1))
  assert.equal((await lead(['file', 'upload', '超限.data'], 9)).error.status, 413)
  assert.ok(!(await readdir(uploads)).some((name) => name.endsWith('.part')))
  const booklet = await upload(pdf.name, pdf.buffer)
  const page = await lead(['file', 'text', booklet.id, '--version', booklet.version, '--page', 2])
  assert.match(page.data.text, /东门/)
  const reference = await upload('安排.md', '# 议程\n\n## 领取凭证\n\n东门领取。')
  const part = await work([
    'file',
    'text',
    reference.id,
    '--version',
    reference.version,
    '--heading',
    '领取凭证',
  ])
  assert.match(part.data.text, /东门领取/)

  // A proposed revision is independent. A concurrent Yjs edit invalidates the previously read base.
  const body = '甲😀\n第二段\n已核对。'
  const report = (await work(['doc', 'create', '--name', '验证报告', '--input', '-'], 0, body)).data
  const firstPage = (await lead(['doc', 'get', report.id, '--size', 2])).data
  assert.equal(firstPage.content, '甲')
  const rest = await lead(['doc', 'get', report.id, '--offset', firstPage.next])
  assert.equal(firstPage.content + rest.data.content, body)
  const versions = await lead(['doc', 'versions', report.id, '--limit', 1])
  assert.equal(versions.data.items[0].versionId, report.versionId)
  const proposal = [
    'doc',
    'propose',
    report.id,
    '--name',
    '独立修订',
    '--base',
    firstPage.base,
    '--revision',
    firstPage.revision,
    '--input',
    '说明.md',
  ]
  await writeFile(join(dir, '说明.md'), '\ufeff# 修订\n请核对。')
  const proposed = (await lead(proposal)).data
  assert.notEqual(proposed.id, report.id)
  assert.equal(proposed.source.resource, report.id)
  assert.ok((await work(['doc', 'get', proposed.id])).data.content.endsWith('# 修订\n请核对。'))
  const active = await room(f, owner, p, report.id)
  try {
    const text = active.doc.getText('source')
    assert.equal(text.toString(), body)
    text.insert(0, '网页更新\n')
    await active.sync()
    const problem = (await lead(proposal, 6)).error
    assert.equal(problem.refresh, '/api/v1' + P + '/documents/' + report.id)
    const snapshot = await lead(['doc', 'get', report.id, '--version', report.versionId])
    assert.equal(snapshot.data.content, body)
    assert.equal((await lead(['doc', 'get', report.id])).data.content, '网页更新\n' + body)
  } finally {
    await active.close()
  }
  const canvas = (await owner(P + '/resources', { key: randomUUID(), kind: 'canvas', name: '指引图' }))
    .id
  const board = await room(f, owner, p, canvas)
  try {
    const note = new Y.Map()
    note.set('kind', 'note')
    note.set('at', { x: 6, y: 12 })
    note.set('text', '东门入口')
    const source = randomUUID()
    board.doc.getMap('shapes').set(source, note)
    await board.sync()
    const item = (await work(['canvas', 'get', canvas, '--source', source])).data.items[0]
    assert.equal(item.text, '东门入口')
    const search = await lead(['search', '--kind', 'canvas', '--q', '东门入口'])
    assert.equal(search.data.items[0].link, item.link)
    assert.equal((await read(['canvas', 'get', canvas], 4)).error.status, 403)
  } finally {
    await board.close()
  }

  // Task IDs, task versions and file/document version IDs are separate values.
  const begin = (await work(['inbox'])).data.cursor
  const create = [
    'task',
    'create',
    '--title',
    '交付项目原件',
    '--acceptance',
    '须有固定版本',
    '--due',
    '2030-07-01',
    '--source',
    source.id + ':' + source.version,
  ]
  const created = await lead(create)
  const task = created.data.id
  const replay = await lead([...create, '--key', created.key])
  assert.ok(replay.replay)
  assert.equal(replay.data.id, task)
  const edited = await lead([
    'task',
    'edit',
    task,
    '--version',
    created.data.version,
    '--due',
    'none',
    '--description',
    '保留原名',
  ])
  const assigned = await lead([
    'task',
    'assign',
    task,
    '--version',
    edited.data.version,
    '--assignee',
    uid,
  ])
  const inbox = (await work(['inbox', '--limit', 1])).data
  assert.equal(inbox.items[0].id, task)
  assert.equal(inbox.items[0].category, 'assigned')
  const context = (await work(['task', 'context', task])).data
  assert.equal(context.task.assignee, uid)
  assert.equal(context.task.version, assigned.data.version)
  assert.equal(context.task.due, null)
  assert.equal(context.task.acceptance, '须有固定版本')
  assert.equal(context.task.description, '保留原名')
  assert.equal(context.files[0].sourceVersion, source.version)
  assert.ok(context.task.allowedActions.includes('start'))
  assert.deepEqual((await read(['task', 'context', task])).data.files, [])
  const conflict = await work(['task', 'start', task, '--version', edited.data.version], 6)
  assert.equal(conflict.error.currentVersion, assigned.data.version)
  assert.ok(conflict.error.requestId)
  const start = (await work(['task', 'start', task, '--version', assigned.data.version])).data
  assert.equal(start.state, 'doing')
  const progress = ['task', 'comment', task, '--input', '-', '--key', randomUUID()]
  await work(progress, 0, '已完成下载验证')
  assert.ok((await work(progress, 0, '已完成下载验证')).replay)
  assert.equal((await work(progress, 6, '同键不同内容')).error.status, 409)
  const attached = await work([
    'task',
    'attach',
    task,
    '--version',
    start.version,
    '--file',
    empty.id + ':' + empty.versionId,
  ])
  const submit = [
    'task',
    'submit',
    task,
    '--version',
    attached.data.version,
    '--reason',
    '已核对交付字节',
    '--file',
    asset.id + ':' + fixed.versionId,
    '--doc',
    report.id + ':' + report.versionId,
    '--key',
    randomUUID(),
  ]
  const submitted = await work(submit)
  assert.equal(submitted.data.state, 'review')
  assert.ok((await work(submit)).replay)
  const path = P + '/tasks/' + task
  const detail = await owner(path)
  assert.equal(detail.comments.length, 1)
  assert.equal(detail.comments[0].agentName, '交付助手')
  assert.equal(detail.events.filter((e) => e.action === 'submit').length, 1)
  assert.equal(detail.events[0].reason, '已核对交付字节')
  const evidence = detail.events[0].artifacts
  assert.ok(evidence.some((x) => x.file === asset.id && x.versionId === fixed.versionId))
  assert.ok(evidence.some((x) => x.document === report.id && x.versionId === report.versionId))
  assert.ok(evidence.some((x) => x.file === empty.id && x.versionId === empty.versionId))
  const review = (await lead(['inbox'])).data.items.find((item) => item.id === task)
  assert.equal(review.category, 'humanReview')
  await owner(path + '/actions', { version: submitted.data.version, action: 'approve' })
  const final = (await work(['task', 'context', task])).data
  assert.equal(final.task.state, 'done')
  assert.equal(final.files.find((item) => item.id === asset.id).acceptedVersion, fixed.versionId)
  const delta = (await work(['changes', '--cursor', begin, '--limit', 1])).data
  assert.equal(delta.more, true)
  const next = (await work(['changes', '--cursor', delta.cursor])).data
  assert.ok(next.items.some((e) => e.task === task && e.source === 'web' && e.action === 'task.approve'))
  assert.equal(next.items.filter((e) => e.task === task && e.action === 'task.submit').length, 1)
  assert.deepEqual((await work(['changes', '--cursor', next.cursor])).data.items, [])
  await lead(['changes', '--cursor', next.cursor], 6)
  const beforeRotation = (await lead(['inbox'])).data.cursor
  const rotated = await owner(P + '/agents/' + first.grant.id + '/rotate', { days: 1 })
  await lead(['me'], 3)
  const renewed = cli(dir, f.address, rotated.token)
  assert.equal((await renewed(['changes', '--cursor', beforeRotation], 6)).error.status, 409)
  assert.ok((await renewed(['inbox'])).data.cursor)
  await member(P + '/agents/' + second.grant.id + '/revoke', {})
  assert.equal((await work(submit, 3)).error.status, 401)
  await work(['me'], 3)
  assert.ok((await member(files)).entries.some((entry) => entry.id === asset.id))
})

const channel = process.env.ORBIT_BROWSER || 'chrome'
const browserName = channel === 'chrome' ? 'Chrome' : channel === 'msedge' ? 'Edge' : channel
test(browserName + ' and orbit.exe exchange files through the live project UI', async (t) => {
  const { chromium } = await import('playwright')
  const { build, preview } = await import('vite')
  const dir = await temporary(t)
  const f = await isolatedService(t, dir)
  const owner = await login(f, { name: 'ui_owner', password: randomUUID() }, 'register')
  const member = await login(f, { name: 'ui_member', password: randomUUID() }, 'register')
  const p = (await owner('/projects', { name: '网页命令行互通' })).id
  const P = '/projects/' + p
  await member('/projects/join', await owner(P + '/invites', {}))
  const grant = await member(P + '/agents', { name: '交付助手', preset: 'full', days: 1 })

  // Isolate both the current Vue build and its HTTP origin from any local dev server or stale dist.
  const config = {
    root: fileURLToPath(new URL('../apps/web/', import.meta.url)),
    cacheDir: join(dir, 'vite-cache'),
    build: { outDir: join(dir, 'web') },
    logLevel: 'error',
    envFile: false,
  }
  await build(config)
  let dropReceipt
  const site = await preview({
    ...config,
    configFile: false,
    preview: {
      host: '127.0.0.1',
      port: 0,
      proxy: {
        '/api': {
          target: f.address,
          changeOrigin: false,
          configure(proxy) {
            proxy.on('proxyRes', (upstream, req, res) => {
              if (
                dropReceipt &&
                req.headers['idempotency-key'] === dropReceipt &&
                upstream.statusCode === 200
              ) {
                // Orbit committed successfully, but the agent never receives the first acknowledgement.
                dropReceipt = undefined
                res.destroy()
              }
            })
          },
        },
        '/collab': { target: f.address.replace('http:', 'ws:'), changeOrigin: false, ws: true },
      },
    },
  })
  let browser
  try {
    const address = 'http://127.0.0.1:' + site.httpServer.address().port
    f.origins.push(address)
    const run = cli(dir, address, grant.token)
    const me = (await run(['me'])).data
    browser = await chromium.launch({ channel })
    const page = await browser.newPage({
      locale: 'zh-CN',
      viewport: { width: 1440, height: 900 },
      reducedMotion: 'reduce',
    })
    page.setDefaultTimeout(12000)
    const errors = []
    page.on('pageerror', (error) => errors.push(error.name))
    await page.context().addCookies([{ url: address, name: 'orbit', value: owner.cookie.split('=')[1] }])
    const button = (name) => page.getByRole('button', { name, exact: true })
    await page.goto(me.project.link.replace(/\/board$/, '/files'))
    await page.getByText('还没有共享文件').waitFor()

    const name = '交付 压缩包.tar.gz'
    const first = randomBytes(40000)
    await writeFile(join(dir, name), first)
    const published = (await run(['file', 'upload', name])).data
    await button('预览 · ' + name).waitFor()
    await button('更多操作 · ' + name).click()
    const downloading = page.waitForEvent('download')
    await button('下载').click()
    const browserFile = await downloading
    assert.equal(browserFile.suggestedFilename(), name)
    assert.deepEqual(await readFile(await browserFile.path()), first)

    const upload = async (action, name, buffer) => {
      const picking = page.waitForEvent('filechooser')
      await button(action).click()
      await (await picking).setFiles({ name, mimeType: 'application/octet-stream', buffer })
      await page.locator('.file-transfers .ok').first().waitFor()
      await button('关闭上传记录').click()
    }
    const second = randomBytes(31000)
    await button('更多操作 · ' + name).click()
    await upload('上传新版本', name, second)
    const index = (await run(['file', 'versions', published.id])).data
    assert.equal(index.number, 2)
    assert.equal(index.items[1].versionId, published.versionId)
    const saved = (await run(['file', 'download', published.id, '--dir', '网页修改'])).data
    assert.equal(saved.name, name)
    assert.equal(saved.versionId, index.versionId)
    assert.deepEqual(await readFile(saved.path), second)

    const original = '网页 上传 数据.custom'
    const bytes = randomBytes(3333)
    await upload('上传文件', original, bytes)
    await button('预览 · ' + original).waitFor()
    const match = (await run(['search', '--kind', 'file', '--q', original])).data.items[0]
    const pulled = (await run(['file', 'download', match.id, '--version', match.versionId])).data
    assert.equal(pulled.path, join(dir, original))
    assert.deepEqual(await readFile(pulled.path), bytes)

    // Acceptance follows the version explicitly submitted by the agent, even if v2 is current.
    await page
      .getByRole('navigation', { name: '工作区' })
      .getByRole('button', { name: '任务看板', exact: true })
      .click()
    const title = '核验压缩包第一版'
    const task = (await run(['task', 'create', '--title', title, '--assignee', me.user.id])).data
    await page.locator('.card').filter({ hasText: title }).click()
    const started = (await run(['task', 'start', task.id, '--version', task.version])).data
    const note = '提交第一版，保留新版供比对。'
    await run(['task', 'comment', task.id, '--body', note])
    await page.locator('.comment').filter({ hasText: note }).waitFor()
    const submit = [
      'task',
      'submit',
      task.id,
      '--version',
      started.version,
      '--file',
      published.id + ':' + published.versionId,
      '--key',
      randomUUID(),
    ]
    dropReceipt = submit.at(-1)
    const interrupted = await run(submit, 8)
    assert.equal(dropReceipt, undefined)
    assert.equal(interrupted.key, submit.at(-1))
    await button('提交版 v1').first().waitFor()
    assert.ok((await run(submit)).replay)
    await button('验收通过').click()
    await button('验收版 v1').first().waitFor()
    const context = (await run(['task', 'context', task.id])).data
    assert.equal(context.task.state, 'done')
    assert.equal(context.files[0].acceptedVersion, published.versionId)
    assert.equal(context.files[0].currentVersion, index.versionId)
    assert.equal(context.events.filter((e) => e.action === 'submit').length, 1)
    await button('验收版 v1').first().click()
    const approved = page.waitForEvent('download')
    await button('下载此版本').click()
    assert.deepEqual(await readFile(await (await approved).path()), first)
    assert.deepEqual(errors, [])
  } finally {
    await browser?.close()
    await site.close()
  }
})
