import { openLogin } from './open-login.mjs'
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TOTP } from 'otpauth'
import { chromium } from 'playwright'
import { transaction } from '../apps/api/src/db.ts'
import { hashPassword } from '../apps/api/src/password.ts'
import { manageLocally } from '../apps/api/src/security/management.ts'
import { replacePassword } from '../apps/api/src/security/passwords.ts'
import { fixture } from './fixture.mjs'
import { homeAccount } from './home-actions.mjs'

delete process.env.ORBIT_ADMIN_PASSWORD_HASH
process.env.PI_MODE = 'off'
process.env.ORBIT_MFA_KEY = randomBytes(32).toString('base64')
process.env.NODE_ENV = 'production'
const dir = await mkdtemp(join(tmpdir(), 'orbit-security-'))
process.env.ORBIT_UPLOADS = dir
let phase = '初始化隔离库'
const outcomes = []
let f, browser
const errors = []
const button = (p, name) => p.getByRole('button', { name, exact: true })
const field = (p, name) => p.getByLabel(name, { exact: true })
const click = (p, name) => button(p, name).click()
const heading = (p, name) => p.getByRole('heading', { name, exact: true }).waitFor()
const loaded = (p) => p.locator('.home,.shell').first().waitFor()
const login = async (p, name, password) => {
  await field(p, '用户名').fill(name)
  await field(p, '密码').fill(password)
  await click(p, '登录')
}
async function page(width = 1280, height = 900) {
  const touch = width < 500
  const p = await browser.newPage({
    locale: 'zh-CN',
    viewport: { width, height },
    reducedMotion: 'reduce',
    isMobile: touch,
    hasTouch: touch,
    colorScheme: touch ? 'dark' : 'light',
  })
  p.setDefaultTimeout(7500)
  p.on('pageerror', () => errors.push(phase))
  p.on('response', (response) => {
    if (response.status() >= 500) errors.push(phase)
  })
  await openLogin(p, f.address)
  await button(p, '注册账号').waitFor()
  return p
}
async function checkBounds(p) {
  const ok = await p.evaluate(() => {
    const root = document.querySelector('dialog[open]') ?? document.documentElement
    const bounds = root.getBoundingClientRect()
    const rows = root.querySelectorAll('button, input, canvas, .security-actions, .issued-codes')
    return (
      document.documentElement.scrollWidth <= innerWidth + 1 &&
      root.scrollWidth <= root.clientWidth + 1 &&
      [...rows].every((row) => {
        const box = row.getBoundingClientRect()
        return box.width === 0 || (box.left >= bounds.left - 1 && box.right <= bounds.right + 1)
      })
    )
  })
  assert.ok(ok)
}
async function shot(p, label) {
  await p.evaluate(() => document.fonts.ready)
  await checkBounds(p)
  // Deliberately never capture a populated password, enrollment, code or clipboard.
  const safe = await p.evaluate(
    () =>
      !document.querySelector('canvas[data-private],code[data-private],.issued-codes') &&
      ![...document.querySelectorAll('input')].some((input) => input.value),
  )
  assert.ok(safe)
  await p.screenshot({
    path: 'test-results/security/' + label + '.png',
    animations: 'disabled',
    fullPage: true,
  })
}
async function expectCodes(p, type) {
  await heading(p, type)
  await checkBounds(p)
  const rows = p.locator('.issued-codes code')
  const codes = await rows.allTextContents()
  assert.ok(codes.length === new Set(codes).size && codes.every((v) => v.length > 20))
  await p.keyboard.press('Escape')
  await click(p, '继续保存')
  await click(p, '我已保存')
  await rows.first().waitFor({ state: 'detached' })
  return codes
}
async function enroll(p) {
  await p.locator('.auth-setup canvas').waitFor()
  await p.waitForFunction(() => {
    const item = document.querySelector('.auth-setup canvas')
    return item && item.width > 200 && item.width === item.height
  })
  await checkBounds(p)
  await p.locator('.auth-setup summary').click()
  const seed = await p.locator('.auth-setup code').innerText()
  const secret = new TOTP({ secret: seed })
  await field(p, '6 位验证码').fill(secret.generate())
  await click(p, '确认绑定')
  const codes = await expectCodes(p, '保存验证器备用码')
  assert.ok(codes.length >= 4)
  await heading(p, '登录')
  return { codes, secret }
}
async function authenticateWithBackup(p, code) {
  await heading(p, '双重验证')
  await click(p, '使用备用码')
  await field(p, '备用码').fill(code)
  await click(p, '验证并登录')
  await loaded(p)
}
async function exercise() {
  f = await fixture()
  // Activate the fixture's pending administrator with the password operation
  // used by admin:password. The browser never receives an initial credential.
  const password = randomUUID()
  const adminId = await transaction(f.db, async (db) => {
    const { rows } = await db.query(
      "SELECT id FROM users WHERE reserved AND name='admin' AND credential_state='pending' FOR UPDATE",
    )
    assert.equal(rows.length, 1)
    await replacePassword(db, rows[0].id, await hashPassword(password))
    return rows[0].id
  })
  browser = await chromium.launch({ channel: process.env.ORBIT_BROWSER || 'chrome' })
  const a = await page()
  const b = await page(320, 540)
  phase = '持久初始密码首登'
  await shot(a, 'login-desktop')
  await shot(b, 'login-mobile')
  await login(a, 'admin', password)
  await loaded(a)
  await a.reload()
  await loaded(a)
  assert.equal((await a.request.get(f.address + '/api/me').then((r) => r.json())).admin, true)
  phase = '管理员自愿绑定验证器'
  await homeAccount(a, '账号安全')
  await click(a, '绑定验证器')
  await a.locator('.auth-setup canvas').waitFor()
  await click(a, '取消')
  await heading(a, '账号安全')
  await click(a, '绑定验证器')
  const adminMfa = await enroll(a)
  await login(a, 'admin', password)
  await heading(a, '双重验证')
  await click(a, '退出')
  await heading(a, '登录')
  await a.reload()
  await heading(a, '登录')
  await login(a, 'admin', password)
  await heading(a, '双重验证')
  await a.reload()
  await heading(a, '双重验证')
  await shot(a, 'factor')
  await authenticateWithBackup(a, adminMfa.codes[0])
  await homeAccount(a, '账号安全')
  await button(a, '验证器备用码').waitFor()
  await shot(a, 'admin-security')
  phase = '更换备用码'
  await click(a, '验证器备用码')
  await field(a, '当前密码').fill(password)
  await click(a, '使用备用码')
  await field(a, '备用码').fill(adminMfa.codes[1])
  await click(a, '更换备用码')
  const updated = await expectCodes(a, '保存验证器备用码')
  assert.ok(updated.every((v) => !adminMfa.codes.includes(v)))
  outcomes.push(
    'admin password login, optional TOTP, challenge cancellation, refresh and backup rotation',
  )

  phase = '窄屏注册与恢复码'
  await click(b, '注册账号')
  await shot(b, 'register-mobile')
  const member = 'contributor'
  const first = randomUUID().slice(0, 8)
  const second = randomUUID().slice(0, 8)
  const third = randomUUID().slice(0, 8)
  await field(b, '用户名').fill(member)
  await field(b, '密码').fill(first.slice(0, 7))
  await click(b, '创建账号')
  await b.getByRole('alert').filter({ hasText: '8 个字符' }).waitFor()
  await field(b, '密码').fill(first)
  await click(b, '创建账号')
  await loaded(b)
  await homeAccount(b, '账号安全')
  await button(b, '密码恢复码').waitFor()
  await shot(b, 'member-mobile')
  await click(b, '密码恢复码')
  await click(b, '领取恢复码')
  const [original] = await expectCodes(b, '保存密码恢复码')
  await homeAccount(b, '账号安全')
  await click(b, '密码恢复码')
  await f.db.query(
    "UPDATE sessions SET reauthenticated=now()-interval '6 min' WHERE uid=(SELECT id FROM users WHERE name=$1)",
    [member],
  )
  await click(b, '更换恢复码')
  await field(b, '当前密码').fill(first)
  await click(b, '更换恢复码')
  const [replacement] = await expectCodes(b, '保存密码恢复码')
  assert.ok(original !== replacement)
  phase = '本人找回密码'
  const uid = (await b.request.get(f.address + '/api/me').then((r) => r.json())).user.id
  const reset = await a.request.post(f.address + '/api/admin/ops/users/' + uid + '/reset', {
    headers: { origin: f.address, 'x-orbit': '1' },
    data: { reason: '本人申请' },
  })
  assert.ok(reset.ok())
  assert.ok(Object.keys(await reset.json()).every((k) => k === 'ok' || k === 'expires'))
  const c = await page(320, 540)
  await click(c, '找回密码')
  await shot(c, 'recover-mobile')
  await c.setViewportSize({ width: 320, height: 336 })
  await field(c, '密码恢复码').click()
  await checkBounds(c)
  await c.setViewportSize({ width: 320, height: 540 })
  await field(c, '用户名').fill(member)
  await field(c, '密码恢复码').fill(original)
  await field(c, '新密码').fill(second)
  await click(c, '重置密码')
  await c.getByRole('alert').waitFor()
  assert.ok((await b.request.get(f.address + '/api/me')).status() === 200)
  await field(c, '密码恢复码').fill(replacement)
  await click(c, '重置密码')
  await heading(c, '登录')
  assert.ok((await b.request.get(f.address + '/api/me')).status() === 401)
  await login(c, member, second)
  await loaded(c)
  phase = '改密与会话失效'
  await homeAccount(c, '账号安全')
  await click(c, '修改密码')
  await shot(c, 'password-mobile')
  await field(c, '当前密码').fill(second)
  await field(c, '新密码').fill(third)
  await click(c, '修改密码')
  await heading(c, '登录')
  outcomes.push('320px touch forms, password recovery, old-code rejection, session revocation')

  phase = '工作区绑定验证器'
  await login(c, member, third)
  await loaded(c)
  await click(c, '创建项目')
  await field(c, '项目名称').fill('校园实践')
  await click(c, '创建')
  await c.locator('.board').waitFor()
  await c.setViewportSize({ width: 1280, height: 860 })
  await click(c, '账号菜单')
  await click(c, '账号安全')
  await button(c, '绑定验证器').waitFor()
  await shot(c, 'workspace-security')
  await f.db.query("UPDATE sessions SET reauthenticated=now()-interval '6 min' WHERE uid=$1", [uid])
  await click(c, '绑定验证器')
  await heading(c, '验证身份')
  await shot(c, 'reauthenticate')
  await field(c, '当前密码').fill(third)
  await click(c, '验证并继续')
  const memberMfa = await enroll(c)
  await c.setViewportSize({ width: 320, height: 540 })
  await login(c, member, third)
  await heading(c, '双重验证')
  await c.reload()
  await heading(c, '双重验证')
  await shot(c, 'factor-mobile')
  await authenticateWithBackup(c, memberMfa.codes[0])
  phase = '手动重置后直接登录'
  await manageLocally(f.db, adminId, 'reset-mfa')
  await a.reload()
  await heading(a, '登录')
  await login(a, 'admin', password)
  await loaded(a)
  await homeAccount(a, '账号安全')
  await button(a, '绑定验证器').waitFor()
  assert.equal(await button(a, '验证器备用码').count(), 0)
  assert.ok(!errors.length)
  outcomes.push('workspace enrollment, SSE logout with one-time codes, narrow screen second factor')
  outcomes.push('manual MFA reset restores password-only admin login')
}
try {
  await exercise()
  for (const item of outcomes) console.log('PASS', item)
} catch (e) {
  // Browser driver errors can echo filled input values. Keep only the phase and source line.
  const line = String(e?.stack).match(/security-browser\.mjs:(\d+)/)?.[1]
  console.error('FAIL', phase, e?.name, line || '', errors.length)
  process.exitCode = 1
} finally {
  await browser?.close()
  await f?.cleanup()
  await rm(dir, { recursive: true, force: true })
}
