import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { agentPrompt, agentScopes, internalPath } from '@orbit/contracts'
import { fixture } from './fixture.mjs'
import { login } from './pi-session.mjs'
import { endpoints } from '../apps/api/src/agents/runtime.ts'
import { discovery } from '../apps/api/src/agents/contract.ts'
import { responses } from '../apps/api/src/agents/responses.ts'

test('Agent discovery matches every operation, schema and trusted deployment origin', async (t) => {
  const f = await fixture()
  t.after(() => f.cleanup())
  const get = async (path) => {
    const r = await fetch(f.address + path, { redirect: 'error' })
    assert.equal(r.status, 200)
    const value = await r.text()
    assert.doesNotMatch(value, /orb_[A-Za-z0-9_-]{43}|orbit\.example/)
    return value
  }
  const [guide, english, skill, spec] = await Promise.all(
    ['/AGENT.md', '/AGENT.en.md', '/SKILL.md', '/openapi.json'].map(get),
  )
  const api = JSON.parse(spec)
  assert.equal(api.openapi, '3.1.1')
  assert.equal(
    api.info.version,
    JSON.parse(await readFile(new URL('../package.json', import.meta.url))).version,
  )
  assert.ok(!spec.includes('/#/'))
  assert.match(spec, /\/p\/[\w-]{8}\/task\/[\w-]{8}"/)
  assert.match(spec, /\/p\/[\w-]{8}\/file\/[\w-]{8}\?v=104"/)
  assert.equal(api.servers[0].url, f.address + '/api/v1')
  assert.deepEqual(api['x-orbit-scopes'], agentScopes)
  for (const text of [guide, english]) {
    assert.ok(text.includes(f.address + '/openapi.json') && text.includes('ORBIT_API_TOKEN'))
  }
  assert.ok(guide.includes('](AGENT.en.md)') && english.includes('](AGENT.md)'))
  assert.ok(skill.startsWith('---\nname: orbit-collaboration') && skill.includes('ORBIT_API_TOKEN'))
  const prompt = agentPrompt(f.address)
  assert.ok(prompt.includes(f.address + '/AGENT.md') && prompt.includes('ORBIT_API_TOKEN'))
  const unlisted = await f.app.inject({ url: '/AGENT.md', headers: { host: 'another.example' } })
  assert.equal(unlisted.statusCode, 403)
  assert.ok(!unlisted.body.includes('another.example'))
  const operations = new Set()
  for (const entry of [...discovery, ...endpoints]) {
    const url = (discovery.includes(entry) ? '' : '/projects/:p') + entry.path
    const path = url.replace(/:(\w+)/g, '{$1}')
    const op = api.paths[path][entry.method.toLowerCase()]
    assert.equal(op.operationId, entry.operationId)
    assert.ok(f.app.hasRoute({ method: entry.method, url: '/api/v1' + url }))
    assert.ok(!operations.has(op.operationId))
    operations.add(op.operationId)
    assert.deepEqual(op['x-orbit-scopes'], entry.scopes)
    assert.deepEqual(
      op.parameters.filter((p) => p.in === 'path').map((p) => p.name),
      [...url.matchAll(/:(\w+)/g)].map((m) => m[1]),
    )
    if (entry.method !== 'GET') {
      assert.ok(
        op.parameters.some((p) => p.in === 'header' && p.required && p.name === 'Idempotency-Key'),
      )
      assert.ok(op.requestBody.required)
    }
    if (!entry.download) {
      responses[op.operationId].parse(op.responses[200].content['application/json'].example)
    } else assert.ok(op.responses[206] && op.responses[416])
  }
  assert.equal(operations.size, Object.values(api.paths).flatMap((x) => Object.keys(x)).length)
  const user = await login(f, { name: 'lin_07', password: randomUUID() }, 'register')
  const p = (await user('/projects', { name: '展览排期' })).id
  const path = '/projects/' + p + '/agents'
  const issue = await user(path, { name: '协调端', preset: 'coordinate' })
  const headers = { authorization: 'Bearer ' + issue.token }
  const me = await (await fetch(f.address + '/api/v1/me', { headers })).json()
  const projectKey = (await user('/me')).projects.find((row) => row.id === p).publicId
  assert.match(projectKey, /^[\w-]{8}$/)
  assert.equal(me.project.link, f.address + '/p/' + projectKey + '/board')
  assert.equal(me.project.api, f.address + '/api/v1/projects/' + p)
  const inbox = f.address + '/api/v1/projects/' + p + '/inbox'
  for (let i = 0; i < 4; i++) {
    const results = await Promise.all(
      Array.from({ length: 6 }, async () => {
        const r = await fetch(inbox, { headers })
        await r.json()
        return r.status
      }),
    )
    assert.deepEqual(results, [200, 200, 200, 200, 200, 200])
  }
  const { grants } = await user(path)
  assert.ok(grants[0].lastUsed)
  assert.ok(!JSON.stringify(grants).includes(issue.token) && !prompt.includes(issue.token))
  const bad = await fetch(f.address + '/api/v1/projects/' + p + '/changes?cursor=expired', { headers })
  assert.equal(bad.status, 409)
  assert.equal((await bad.json()).code, 'CONFLICT')
  const missing = await fetch(f.address + '/api/v1/unknown', { headers })
  assert.equal(missing.status, 404)
  assert.ok((await missing.json()).requestId)
  for (const [file, title, description] of [
    ['AGENT-QUICKSTART.md', '接入演示', '提交一份接入检查记录'],
    ['AGENT-QUICKSTART.en.md', 'Integration demo', 'Submit an integration test report'],
  ]) {
    await t.test(file + ' reads, delivers and will not resubmit a review', async () => {
      const md = await readFile(new URL('../docs/' + file, import.meta.url), 'utf8')
      const project = (await user('/projects', { name: title })).id
      const root = '/projects/' + project
      const grant = await user(root + '/agents', { name: title, preset: 'coordinate' })
      const source = md.split('```js')[1].split('```')[0]
      const run = async (...args) => {
        const { stdout } = await promisify(execFile)(
          process.execPath,
          ['--input-type=module', '--eval', source, 'demo.mjs', f.address, ...args],
          { env: { ...process.env, ORBIT_API_TOKEN: grant.token }, windowsHide: true },
        )
        assert.ok(!stdout.includes(grant.token))
        return stdout
      }
      const id = (await user('/me')).user.id
      const { id: task } = await user(root + '/tasks', {
        key: randomUUID(),
        title,
        assignee: id,
        description,
      })
      assert.match(await run(), /todo/)
      const result = (await run('--deliver-demo')).trim().split('\n').at(-1)
      const [state, taskLink, versionLink] = result.split(/\s+/)
      assert.equal(state, 'review')
      const resolve = async (href) => {
        const url = new URL(href)
        assert.equal(url.origin, f.address)
        assert.match(url.pathname, /^\/p\/[\w-]{8}\/(task|doc)\/[\w-]{8}$/)
        const { ids } = await user('/links/resolve?path=' + encodeURIComponent(url.pathname))
        return internalPath(url.pathname + url.search, (kind) => ids[kind])
      }
      assert.equal(await resolve(taskLink), '/' + project + '/board?task=' + task)
      assert.match(await resolve(versionLink), new RegExp('^/' + project + '/doc/\\d+\\?version=\\d+$'))
      assert.match(await run('--deliver-demo'), /review/)
      assert.equal((await f.db.query('SELECT id FROM comments WHERE task=$1', [task])).rowCount, 1)
      assert.equal(
        (await f.db.query("SELECT task FROM task_events WHERE task=$1 AND action='submit'", [task]))
          .rowCount,
        1,
      )
    })
  }

  await t.test('retries after an origin change keep the original document and version', async () => {
    // Use the local HTTP fixture with two successive, trusted public origins.
    const from = 'http://old.example.org:9443'
    const to = 'http://new.example.org:8443'
    const key = randomUUID()
    const body = JSON.stringify({ name: '迁移自 ' + from, content: '发布记录' })
    const send = async (replay) => {
      const res = await f.inject({
        method: 'POST',
        url: new URL(me.project.api).pathname + '/documents',
        headers: {
          ...headers,
          host: new URL(replay ? to : from).host,
          'Content-Type': 'application/json',
          'Idempotency-Key': key,
        },
        payload: body,
      })
      assert.equal(res.statusCode, 200)
      assert.equal(res.headers['idempotent-replay'], replay ? 'true' : undefined)
      return res.json()
    }
    const previous = f.origins.splice(0, f.origins.length, from)
    try {
      const old = await send(false)
      assert.ok(old.link.startsWith(from + '/p/' + projectKey + '/doc/'))
      const match = [p, issue.grant.id, String(old.id)]
      const where =
        " WHERE project=$1 AND agent=$2 AND operation LIKE 'createDocument:%' AND result->>'id'=$3"
      const snapshot = async () =>
        (await f.db.query('SELECT result FROM agent_operations' + where, match)).rows
      f.origins[0] = to
      const current = await send(true)
      const link = to + new URL(old.link).pathname
      assert.deepEqual(current, { ...old, link, versionLink: link + '?version=' + old.versionId })
      assert.deepEqual(await snapshot(), [{ result: old }])
      // Exercise a receipt written by the former hash router in this isolated fixture.
      const path = '/#/' + p + '/doc/' + old.id
      const legacy = {
        ...old,
        link: from + path,
        versionLink: from + path + '?version=' + old.versionId,
      }
      await f.db.query('UPDATE agent_operations SET result=$4' + where, [...match, legacy])
      assert.deepEqual(await send(true), {
        ...old,
        link: to + path,
        versionLink: to + path + '?version=' + old.versionId,
      })
      assert.deepEqual(await snapshot(), [{ result: legacy }])
      assert.equal(
        (await f.db.query('SELECT id FROM resources WHERE project=$1 AND name=$2', [p, old.name]))
          .rowCount,
        1,
      )
    } finally {
      f.origins.splice(0, f.origins.length, ...previous)
    }
  })
})
