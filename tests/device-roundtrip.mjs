import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { access, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { chromium } from 'playwright'
import { fixture } from './fixture.mjs'
import { login } from './pi-session.mjs'
import { linkMap } from './urls.mjs'

const exe = resolve(
  process.env.ORBIT_CLI_EXE || 'clients/windows/Cli/bin/Release/net10.0/win-x64/publish/orbit.exe',
)
const credential = /(?:odc|orb)_[A-Za-z0-9_-]{43}/
const shortCode = /^[BCDFGHJKLMNPQRSTVWXZ]{4}-[BCDFGHJKLMNPQRSTVWXZ]{4}$/
const button = (page, name) => page.getByRole('button', { name, exact: true })
const field = (page, name) => page.getByLabel(name, { exact: true })

function jsonLine(text) {
  assert.ok(text.trim() && !text.trim().includes('\n'), 'Expected a single CLI JSON line')
  try {
    return JSON.parse(text)
  } catch {
    // JSON syntax errors can include a fragment of the private verification event.
    throw Error('Invalid JSON from the CLI')
  }
}

function client(cwd, origin) {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([k]) => !/^(ORBIT_|DOTNET_BUNDLE_EXTRACT_BASE_DIR$)/i.test(k)),
  )
  env.ORBIT_CLI_CONFIG_DIR = join(cwd, 'profiles')
  env.DOTNET_BUNDLE_EXTRACT_BASE_DIR = join(cwd, 'runtime')
  return async function run(args, exit = 0, confirm) {
    const child = spawn(exe, [...args.map(String), '--json'], {
      cwd,
      env,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 60000,
    })
    const closed = once(child, 'close')
    let stdout = ''
    let stderr = ''
    let verification
    child.stdout.setEncoding('utf8').on('data', (part) => (stdout += part))
    child.stderr.setEncoding('utf8').on('data', (part) => {
      stderr += part
      if (!confirm || verification || !stderr.includes('\n')) return
      verification = Promise.resolve()
        .then(async () => {
          assert.ok(!credential.test(stderr), 'Credential in CLI verification event')
          const event = jsonLine(stderr)
          assert.ok(event.event === 'verification' && shortCode.test(event.userCode))
          assert.ok(event.verificationUri === origin + '/device')
          assert.ok(event.expiresIn > 0 && event.interval > 0)
          await confirm(event.userCode)
        })
        .catch((error) => {
          child.kill()
          return error
        })
    })
    const [code] = await closed
    const failure = await verification
    if (failure) throw failure
    assert.ok(!credential.test(stdout + stderr), 'Credential in CLI output')
    if (confirm) {
      assert.ok(verification, 'No browser verification event')
      const event = jsonLine(stderr)
      assert.ok(!stdout.includes(event.userCode), 'Short code repeated in the command result')
    } else assert.ok(!stderr, 'Unexpected CLI diagnostic output')
    assert.equal(code, exit, args[0] + ' returned exit code ' + code)
    const result = jsonLine(stdout)
    assert.equal(result.ok, exit === 0)
    return exit === 0 ? result.data : result.error
  }
}

// Exercise the actual copy buttons without touching the operator's system clipboard.
// Keep only booleans in the page and never execute text read from the UI.
async function checkGuide(page, project, uid) {
  await page.evaluate(
    ({ project, uid }) => {
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          writeText: async (text) => {
            const safe =
              !/(orb_|odc_|Bearer\s|ORBIT_API_TOKEN|[a-z0-9_-]{36,}|[BCDFGHJKLMNPQRSTVWXZ]{4}-[BCDFGHJKLMNPQRSTVWXZ]{4})/i.test(
                text,
              )
            window.checkedCopy = {
              safe,
              command: text === 'orbit login --server ' + location.origin,
              prompt:
                text.includes('orbit auth status --json') &&
                text.includes(location.origin) &&
                text.includes('账号 #' + uid) &&
                text.includes('项目 #' + project) &&
                text.includes('授权范围') &&
                text.includes('orbit inbox --project ' + project + ' --json') &&
                text.split('--project ' + project).length >= 3,
            }
          },
        },
      })
    },
    { project, uid },
  )
  const guide = page.locator('.agent-guide')
  await guide.locator('summary').click()
  assert.equal(await button(guide, '本地 CLI').getAttribute('aria-pressed'), 'true')
  await button(guide, '复制登录命令').click()
  await button(guide, '登录命令已复制').waitFor()
  assert.ok(await page.evaluate(() => window.checkedCopy.safe && window.checkedCopy.command))
  await button(guide, '复制接入提示词').click()
  await guide.getByText('接入提示词已复制').waitFor()
  assert.ok(await page.evaluate(() => window.checkedCopy.safe && window.checkedCopy.prompt))
  await guide.locator('summary').click()
}

test(
  'Windows CLI signs in through Orbit Web and both sides observe the same project grants',
  {
    skip: process.platform !== 'win32' && 'Windows CLI and DPAPI required',
  },
  async (t) => {
    await access(exe)
    const dir = await mkdtemp(join(tmpdir(), 'orbit-roundtrip-'))
    let f, browser
    t.after(async () => {
      try {
        await browser?.close()
      } finally {
        try {
          await f?.cleanup()
        } finally {
          await rm(dir, { recursive: true, force: true, maxRetries: 6, retryDelay: 200 })
        }
      }
    })
    process.env.PI_FORCE_OFF = '1'
    process.env.NODE_ENV = 'test'
    process.env.ORBIT_UPLOADS = join(dir, 'uploads')
    f = await fixture()
    const api = await login(f, { name: 'cli_operator', password: randomUUID() }, 'register')
    const uid = (await api('/me')).user.id
    const other = (await api('/projects', { name: '独立项目' })).id
    const projectName = '联展筹备'
    const project = (await api('/projects', { name: projectName })).id
    const task = await api('/projects/' + project + '/tasks', {
      key: randomUUID(),
      title: '确认进场时间',
      description: '向展馆确认周五的入场时段',
      assignee: uid,
    })
    const urls = await linkMap(f)
    const run = client(dir, f.address)
    const status = ['auth', 'status']
    const inbox = ['inbox', '--project', project]
    assert.equal((await run(status, 3)).code, 'NOT_LOGGED_IN')

    browser = await chromium.launch({ channel: process.env.ORBIT_BROWSER || 'chrome' })
    const context = await browser.newContext({ locale: 'zh-CN' })
    context.setDefaultTimeout(10000)
    const [name, value] = api.cookie.split('=')
    await context.addCookies([{ name, value, url: f.address }])
    const faults = []
    const decisions = []
    context.on('page', (page) => page.on('pageerror', () => faults.push('UI exception')))
    context.on('response', (res) => {
      if (res.status() >= 500) faults.push(res.status())
    })
    context.on('request', (req) => {
      const path = new URL(req.url()).pathname
      if (path === '/api/device/decision') decisions.push(req.postDataJSON().approve)
      if (/^\/api\/device\/(code|token|revoke)$/.test(path) || credential.test(req.url()))
        faults.push('Unexpected browser credential exchange')
    })
    const settings = await context.newPage()
    await settings.goto(urls.href('/' + project + '/settings/agents'))
    await settings.getByText('尚无授权', { exact: true }).waitFor()
    const page = await context.newPage()
    const loginDevice = (label) =>
      run(['login', '--server', f.address, '--no-browser'], label ? 0 : 4, async (code) => {
        await page.bringToFront()
        await page.goto(f.address + '/device')
        const input = field(page, '登录短码')
        assert.ok(!(await input.inputValue()))
        // Avoid Playwright errors that quote the text being entered.
        await input.fill(code).catch(() => {
          throw Error('Could not enter CLI confirmation code')
        })
        await button(page, '继续').click()
        await page.getByRole('heading', { name: '确认 CLI 登录' }).waitFor()
        assert.ok((await page.locator('.device-challenge code').innerText()) === code)
        assert.ok(page.url() === f.address + '/device')
        assert.equal(await field(page, '授权名称').inputValue(), 'Orbit CLI · Windows')
        if (label) {
          await page.getByRole('combobox', { name: '授权项目' }).click()
          await page.getByRole('option', { name: projectName, exact: true }).click()
          await field(page, '授权名称').fill(label)
        }
        await button(page, label ? '允许登录' : '拒绝登录').click()
        await page
          .getByRole('heading', { name: label ? '已允许 CLI 登录' : '已拒绝 CLI 登录' })
          .waitFor()
        assert.ok(!(await page.locator('body').innerText()).includes(code))
      })
    const refresh = async () => {
      await settings.bringToFront()
      await button(settings, '刷新授权').click()
    }
    const grant = (id) =>
      settings.locator('.agent-grant').filter({
        has: settings.getByText('只读 · #' + id, { exact: true }),
      })
    const state = (id, text) => grant(id).getByText(text, { exact: true }).waitFor()
    const first = await loginDevice('展馆工作站')
    assert.equal(first.source, 'device')
    assert.equal(first.storage, 'dpapi-current-user')
    assert.equal(first.server, f.address)
    assert.equal(first.user.id, uid)
    assert.equal(first.project.id, project)
    assert.equal(first.agent.preset, 'read')
    assert.deepEqual(first.scopes, ['tasks:read'])
    await refresh()
    await state(first.agent.id, '有效')
    await grant(first.agent.id).getByText('展馆工作站', { exact: true }).waitFor()
    await checkGuide(settings, project, uid)
    const active = await run(status)
    assert.equal(active.agent.id, first.agent.id)
    assert.equal(active.server, f.address)
    assert.equal(active.user.id, uid)
    assert.equal(active.project.id, project)
    assert.deepEqual(active.scopes, ['tasks:read'])
    assert.deepEqual(
      (await run(['projects'])).items.map((p) => p.id),
      [project],
    )
    assert.equal((await run(['inbox', '--project', other], 4)).code, 'PROJECT_MISMATCH')
    assert.deepEqual(
      (await run(inbox)).items.map((v) => v.id),
      [task.id],
    )
    const details = await run(['task', 'context', task.id, '--project', project])
    assert.equal(details.task.assignee, uid)
    assert.equal(details.task.title, '确认进场时间')
    assert.equal(details.task.description, '向展馆确认周五的入场时段')
    const start = ['task', 'start', task.id, '--project', project, '--version', details.task.version]
    assert.equal((await run(start, 4)).status, 403)
    assert.equal((await run(inbox)).items[0].version, details.task.version)

    // Denial must leave the previous local choice intact. Replacement revokes precisely that grant.
    assert.equal((await loginDevice()).code, 'ACCESS_DENIED')
    assert.equal((await run(status)).agent.id, first.agent.id)
    const replacement = await loginDevice('新工作站')
    assert.notEqual(replacement.agent.id, first.agent.id)
    assert.equal((await run(status)).agent.id, replacement.agent.id)
    await refresh()
    await state(first.agent.id, '已撤销')
    await state(replacement.agent.id, '有效')
    const row = grant(replacement.agent.id)
    await row.locator('summary').click()
    await button(row, '撤销授权').click()
    await button(settings.getByRole('dialog', { name: '撤销授权' }), '确认撤销').click()
    await state(replacement.agent.id, '已撤销')
    for (const args of [status, inbox]) assert.equal((await run(args, 3)).status, 401)
    await run(['logout'])
    assert.equal((await run(status, 3)).code, 'NOT_LOGGED_IN')

    const last = await loginDevice('临时工作站')
    assert.equal((await run(['logout', '--project', project])).revoked, true)
    await refresh()
    await state(last.agent.id, '已撤销')
    assert.equal(await settings.locator('.agent-grant').count(), 3)
    assert.equal((await run(status, 3)).code, 'NOT_LOGGED_IN')
    assert.deepEqual(decisions, [true, false, true, true])
    assert.deepEqual(faults, [])
  },
)
