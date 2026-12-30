import { openLogin } from './open-login.mjs'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { roomIdentity } from '@orbit/contracts'
import { chromium } from 'playwright'
import { digest } from '../apps/api/src/db.ts'
import { fixture } from './fixture.mjs'
import { login } from './pi-session.mjs'

process.env.ORBIT_UPLOADS = await mkdtemp(join(tmpdir(), 'orbit-device-ui-'))
process.env.PI_FORCE_OFF = '1'
const f = await fixture()
let browser
const problems = []
const decisions = []
const responses = []
const codes = []
let inspections = 0
const device = f.address + '/device'
const button = (p, name) => p.getByRole('button', { name, exact: true })
const combo = (p, name) => p.getByRole('combobox', { name, exact: true })
const option = (p, name) => p.getByRole('option', { name, exact: true })
const field = (p, name) => p.getByLabel(name, { exact: true })
const heading = (p, name) => p.getByRole('heading', { name, exact: true }).waitFor()
const choose = async (p, label, value) => {
  await combo(p, label).click()
  await option(p, value).click()
}
const credential = /(?:odc_|orb_)[a-zA-Z0-9_-]{43}/
function hasSecret(s) {
  const compact = s.toUpperCase().replace(/[ -]/g, '')
  return credential.test(s) || codes.some((code) => compact.includes(code.replace('-', '')))
}
async function open(api) {
  const context = await browser.newContext({ locale: 'zh-CN', viewport: { width: 1320, height: 840 } })
  if (api) {
    const [name, value] = api.cookie.split('=')
    await context.addCookies([{ name, value, url: f.address }])
  }
  const p = await context.newPage()
  p.setDefaultTimeout(9000)
  p.on('pageerror', () => problems.push('Uncaught browser error'))
  p.on('console', (m) => {
    if (hasSecret(m.text())) problems.push('Code in console')
  })
  p.on('response', (res) => {
    if (res.status() >= 500) problems.push('HTTP ' + res.status())
    if (res.ok() && new URL(res.url()).pathname.startsWith('/api/device/'))
      responses.push(
        res.text().then(
          (text) => !credential.test(text) && !/"(?:device_code|access_token|token)"/.test(text),
          () => false,
        ),
      )
  })
  p.on('request', (req) => {
    const { pathname, searchParams } = new URL(req.url())
    if (hasSecret(req.url()) || Array.from(searchParams.values()).some(hasSecret))
      problems.push('Code in URL')
    if (!pathname.startsWith('/api/device/')) return
    if (req.method() !== 'POST' || !['/api/device/inspect', '/api/device/decision'].includes(pathname))
      problems.push('Unexpected browser device endpoint')
    const body = req.postDataJSON()
    if (['device_code', 'token', 'access_token', 'password', 'factor'].some((k) => k in body))
      problems.push('Sensitive field in device payload')
    if (pathname.endsWith('/inspect')) inspections++
    if (pathname.endsWith('/decision')) {
      const { approve, project, membership, expectedManage, preset, days, name, extras } = body
      decisions.push(
        approve
          ? { approve, project, membership, expectedManage, preset, days, name, extras }
          : { approve },
      )
    }
  })
  if (api) await p.goto(device)
  else await openLogin(p, device + '?user_code=BBBB-BBBB#demo')
  return p
}
// The simulated CLI has no cookies or browser Origin. Its credential never goes to Playwright.
async function cli(path, data) {
  const response = await fetch(f.address + '/api/device/' + path, {
    method: 'POST',
    body: new URLSearchParams({ client_id: 'orbit-cli', ...data }),
  })
  assert.equal(response.status, 200)
  return response.json()
}
async function begin(name = 'Orbit CLI · Windows 11') {
  const { user_code, device_code, verification_uri } = await cli('code', { device_name: name })
  assert.equal(verification_uri, device)
  codes.push(user_code)
  const hash = digest(device_code)
  return {
    code: user_code,
    async expire() {
      await f.db.query(
        "UPDATE device_authorizations SET expires=now()-interval '1 second' WHERE device_hash=$1",
        [hash],
      )
    },
    async redeem() {
      await f.db.query(
        "UPDATE device_authorizations SET poll_after=now()-interval '1 second' WHERE device_hash=$1",
        [hash],
      )
      const { scope, token_type, access_token, expires_in } = await cli('token', {
        grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
        device_code,
      })
      assert.ok(!!access_token && token_type === 'Bearer')
      return { scope, expires_in }
    },
  }
}
async function privateState(p, finished = false) {
  assert.ok(p.url() === device)
  const { stored, visible } = await p.evaluate(() => ({
    stored: JSON.stringify([localStorage, sessionStorage, history.state]),
    visible: document.body.innerText,
  }))
  assert.ok(!hasSecret(stored))
  assert.ok(!credential.test(visible))
  if (finished) assert.ok(!hasSecret(visible))
}
async function inspect(p, request) {
  const input = field(p, '登录短码')
  assert.ok(!(await input.inputValue()))
  await input.fill(request.code.toLowerCase().replace('-', ' '))
  assert.ok((await input.inputValue()) === request.code)
  await input.press('Enter')
  await heading(p, '确认 CLI 登录')
  assert.ok((await p.locator('.device-challenge code').innerText()) === request.code)
  assert.match(await p.getByRole('timer').innerText(), /剩余 (10:00|09:\d{2})/)
  await privateState(p)
}
async function during(p, endpoint, action, change) {
  const release = Promise.withResolvers()
  const path = '**/api/device/' + endpoint
  await p.route(
    path,
    async (route) => {
      await release.promise
      await route.continue()
    },
    { times: 1 },
  )
  try {
    await Promise.all([p.waitForRequest(path), button(p, action).click()])
    await change()
  } finally {
    release.resolve()
  }
}
async function layout(p, narrow) {
  await p.setViewportSize(narrow ? { width: 320, height: 640 } : { width: 1320, height: 840 })
  await p.emulateMedia({
    colorScheme: narrow ? 'dark' : 'light',
    reducedMotion: narrow ? 'reduce' : 'no-preference',
  })
  const overflow = await p.evaluate(async (narrow) => {
    document.documentElement.style.fontSize = narrow ? '125%' : ''
    await document.fonts.ready
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
    const nodes =
      'body, .device-page, .device-surface, .device-surface section, .device-identity dd, .device-challenge, .device-grant .grant-fields, .grant-project .select-value, .device-grant .check, .device-grant footer'
    return Array.from(document.querySelectorAll(nodes))
      .filter((node) => node.clientWidth && node.scrollWidth > node.clientWidth + 2)
      .map((node) => node.className || node.nodeName)
  }, narrow)
  assert.deepEqual(overflow, [])
  if (narrow) {
    await p.locator('html[data-theme=dark]').waitFor()
    assert.equal(
      await p.locator('.device-surface').evaluate((el) => getComputedStyle(el).animationName),
      'none',
    )
  }
}
try {
  browser = await chromium.launch({ channel: process.env.ORBIT_BROWSER || 'chrome' })
  const credentials = { name: 'teamowner', password: randomUUID(), nickname: '协作'.repeat(15) }
  const owner = await login(f, credentials, 'register')
  const member = await login(f, { name: 'reader', password: randomUUID() }, 'register')
  const title = '联合开放日'
  const project = (await owner('/projects', { name: title })).id
  const root = '/projects/' + project
  const twin = (await owner('/projects', { name: title })).id
  const long = '跨团队'.repeat(32) + '接待组'
  await owner('/projects', { name: long })
  const archived = (await owner('/projects', { name: '已收官' })).id
  await owner('/projects/' + archived + '/archive', { version: 1 })
  const { user, projects } = await owner('/me')
  const p = await open()
  await field(p, '用户名').waitFor()
  const loginURL = new URL(p.url())
  assert.equal(loginURL.pathname, '/login')
  assert.equal(loginURL.searchParams.get('next'), '/device')
  await field(p, '用户名').fill(credentials.name)
  await field(p, '密码').fill(credentials.password)
  await button(p, '登录').click()
  await heading(p, '登录 Orbit CLI')
  await privateState(p)
  await layout(p, true)
  await layout(p, false)
  const input = field(p, '登录短码')
  assert.equal(await input.inputValue(), '')
  assert.equal(inspections, 0)
  for (const invalid of ['BBBBBBBBB', '1234-5678', 'odc_' + 'x'.repeat(43)]) {
    await input.fill(invalid)
    assert.equal(await input.inputValue(), '')
    assert.ok(await button(p, '继续').isDisabled())
  }
  await input.pressSequentially('bbbbbbbb')
  assert.equal(await input.inputValue(), 'BBBB-BBBB')
  await button(p, '继续').click()
  await p.getByText(/短码无效或已过期/).waitFor()
  await p.route('**/api/device/inspect', (r) => r.fulfill({ status: 429, json: {} }), { times: 1 })
  await button(p, '继续').click()
  await p.getByText(/尝试次数过多/).waitFor()
  await input.clear()
  const first = await begin('工作站'.repeat(16))
  await inspect(p, first)
  await p.getByText(f.address, { exact: true }).waitFor()
  await p.getByText(/@teamowner/).waitFor()
  await p.getByText('工作站'.repeat(16), { exact: true }).waitFor()
  const allow = button(p, '允许登录')
  assert.ok(await allow.isDisabled())
  await combo(p, '授权项目').click()
  assert.equal(await option(p, '已收官').count(), 0)
  assert.ok(await option(p, '项目 #' + twin + ' · ' + title).isVisible())
  await option(p, long).click()
  await layout(p, true)
  await layout(p, false)
  assert.equal(await combo(p, '权限预设').innerText(), '只读')
  await choose(p, '权限预设', '项目协调')
  await field(p, '读取文档正文与版本').check()
  await field(p, '提交文档修订提案').check()
  await field(p, '读取文档正文与版本').uncheck()
  assert.equal(await field(p, '提交文档修订提案').count(), 0)
  await field(p, '检索和下载共享文件及历史版本').check()
  await field(p, '为有权管理的文件发布新版').check()
  await choose(p, '授权项目', '项目 #' + project + ' · ' + title)
  assert.equal(await combo(p, '权限预设').innerText(), '只读')
  assert.equal(await p.locator('input[type=checkbox]:checked').count(), 0)
  const days = field(p, '有效期（天）')
  const name = field(p, '授权名称')
  for (const value of ['0', '1.5', '366', '']) {
    await days.fill(value)
    assert.ok(await allow.isDisabled())
  }
  await days.fill('365')
  for (const blocked of [
    'orb_' + 'x'.repeat(43),
    '备注 ' + first.code.toLowerCase().replace('-', ' '),
  ]) {
    await name.fill(blocked)
    assert.ok(!(await name.inputValue()) && (await allow.isDisabled()))
  }
  await name.fill('我的工作站')
  await name.press('Enter')
  await days.press('Enter')
  assert.equal(decisions.length, 0)
  await f.db.query("UPDATE sessions SET reauthenticated=now()-interval '10 minutes' WHERE uid=$1", [
    user.id,
  ])
  const dialog = p.getByRole('dialog', { name: '验证身份' })
  await allow.click()
  await button(dialog, '取消').click()
  await dialog.waitFor({ state: 'hidden' })
  assert.equal(decisions.length, 0)
  await allow.evaluate((node) => {
    node.click()
    node.click()
  })
  await field(dialog, '当前密码').fill(credentials.password)
  await button(dialog, '验证并授权').click()
  await heading(p, '已允许 CLI 登录')
  await privateState(p, true)
  assert.deepEqual(decisions, [
    {
      approve: true,
      project,
      membership: roomIdentity(
        user.id,
        projects.find((v) => v.id === project),
      ),
      expectedManage: true,
      name: '我的工作站',
      preset: 'read',
      extras: [],
      days: 365,
    },
  ])
  assert.equal((await owner(root + '/agents')).grants.length, 0)
  assert.deepEqual(await first.redeem(), { scope: 'tasks:read', expires_in: 365 * 86400 })
  assert.equal((await owner(root + '/agents')).grants[0].name, '我的工作站')
  await layout(p, true)
  await layout(p, false)

  const q = await open(member)
  const denied = await begin()
  await inspect(q, denied)
  await heading(q, '暂无可授权的项目')
  await layout(q, true)
  await layout(q, false)
  assert.equal(await button(q, '允许登录').count(), 0)
  await button(q, '拒绝登录').click()
  await heading(q, '已拒绝 CLI 登录')
  await privateState(q, true)
  assert.deepEqual(decisions.at(-1), { approve: false })
  await button(q, '输入其他短码').click()
  await field(q, '登录短码').fill(denied.code)
  await button(q, '继续').click()
  await heading(q, '登录请求已处理')
  assert.equal(decisions.length, 2)
  await member('/projects/join', await owner(root + '/invites', {}))
  await button(q, '输入其他短码').click()
  const scoped = await begin()
  await inspect(q, scoped)
  await choose(q, '授权项目', title)
  await combo(q, '权限预设').click()
  assert.equal(await option(q, '项目协调').count(), 0)
  await option(q, '完全权限').click()
  assert.doesNotMatch(await q.locator('.grant-scopes').innerText(), /指派/)
  await layout(q, true)
  await layout(q, false)
  await choose(q, '权限预设', '处理任务')
  await field(q, '读取文档正文与版本').check()
  await field(q, '提交文档修订提案').check()
  await field(q, '有效期（天）').fill('1')
  await button(q, '允许登录').click()
  await heading(q, '已允许 CLI 登录')
  assert.equal(decisions.at(-1).expectedManage, false)
  assert.deepEqual(decisions.at(-1).extras, ['documents:read', 'documents:propose'])
  const grant = await scoped.redeem()
  assert.equal(grant.expires_in, 86400)
  assert.match(grant.scope, /documents:propose/)
  assert.doesNotMatch(grant.scope, /tasks:assign|files:read/)

  // A role change between inspection and commit requires a new project confirmation.
  await button(q, '输入其他短码').click()
  const pending = await begin()
  await inspect(q, pending)
  await choose(q, '授权项目', title)
  await choose(q, '权限预设', '完全权限')
  const memberId = (await member('/me')).user.id
  await owner('/account/reauth', { password: credentials.password })
  await during(q, 'decision', '允许登录', () =>
    owner(root + '/members/' + memberId + '/role', { role: 'admin', version: 1 }, 200, 'PATCH'),
  )
  await q.getByText(/项目权限已变化/).waitFor()
  assert.ok(await button(q, '允许登录').isDisabled())
  assert.equal(await combo(q, '权限预设').innerText(), '只读')
  assert.equal((await member(root + '/agents')).grants.length, 1)
  await choose(q, '授权项目', title)
  assert.equal(await q.getByText(/项目权限已变化/).count(), 0)
  await choose(q, '权限预设', '项目协调')
  await pending.expire()
  await button(q, '允许登录').click()
  await heading(q, '登录短码已过期')
  await privateState(q, true)
  assert.equal((await member(root + '/agents')).grants.length, 1)

  // Expiration while the user is still verifying must close the prompt without sending a decision.
  const sent = decisions.length
  await button(p, '输入其他短码').click()
  // Simulate a database two minutes ahead, with 30 seconds already elapsed.
  // Leave the browser's own clock running for menus and focus events.
  await p.route(
    '**/api/device/inspect',
    async (route) => {
      const response = await route.fetch()
      const data = await response.json()
      data.server_time = new Date(Date.parse(data.server_time) + 120_000).toISOString()
      data.expires = new Date(Date.parse(data.expires) + 90_000).toISOString()
      await route.fulfill({ response, json: data })
    },
    { times: 1 },
  )
  const waiting = await begin()
  await inspect(p, waiting)
  assert.match(await p.getByRole('timer').innerText(), /剩余 09:(30|2\d)/)
  await choose(p, '授权项目', '项目 #' + project + ' · ' + title)
  await f.db.query("UPDATE sessions SET reauthenticated=now()-interval '10 minutes' WHERE uid=$1", [
    user.id,
  ])
  await allow.click()
  await dialog.waitFor()
  await p.clock.setFixedTime(new Date(Date.now() + 11 * 60 * 1000))
  await p.evaluate(() => window.dispatchEvent(new Event('focus')))
  await heading(p, '登录短码已过期')
  await dialog.waitFor({ state: 'hidden' })
  assert.equal(decisions.length, sent)
  await privateState(p, true)

  // After logout the return path and the next account's page must contain no previous request.
  await button(q, '输入其他短码').click()
  const interrupted = await begin()
  await inspect(q, interrupted)
  await button(q, '重新输入短码').click()
  await privateState(q, true)
  await field(q, '登录短码').fill(interrupted.code)
  await during(q, 'inspect', '继续', () => member('/auth/logout', {}))
  await field(q, '用户名').waitFor()
  assert.equal(new URL(q.url()).searchParams.get('next'), '/device')
  await field(q, '用户名').fill(credentials.name)
  await field(q, '密码').fill(credentials.password)
  await button(q, '登录').click()
  await heading(q, '登录 Orbit CLI')
  assert.equal(await field(q, '登录短码').inputValue(), '')
  await privateState(q, true)
  assert.equal(decisions.length, sent)
  assert.ok(responses.length && (await Promise.all(responses)).every(Boolean))
  assert.deepEqual(problems, [])
  console.log('Device authorization browser checks passed.')
} finally {
  await browser?.close()
  await f.cleanup()
  await rm(process.env.ORBIT_UPLOADS, { recursive: true, force: true, maxRetries: 5 })
}
