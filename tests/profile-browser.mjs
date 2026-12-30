import { openLogin } from './open-login.mjs'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { createCanvas } from '@napi-rs/canvas'
import { chromium } from 'playwright'
import { linkMap } from './urls.mjs'
import { fixture } from './fixture.mjs'
import { homeAccount } from './home-actions.mjs'
import { login } from './pi-session.mjs'
import { client } from './agent-client.mjs'

const f = await fixture(),
  errors = []
let browser
const root = 'test-results/profiles'
await mkdir(root, { recursive: true })
const btn = (p, name) => p.getByRole('button', { name, exact: true })
const click = (p, name) => btn(p, name).first().click()
const screen = async (p, name) => {
  await p.evaluate(async () => {
    await document.fonts.ready
    await Promise.all(
      document
        .getAnimations()
        .filter((a) => a.effect.getTiming().iterations === 1)
        .map((a) => a.finished.catch(() => {})),
    )
  })
  const extra = await p.evaluate(() =>
    [
      document.documentElement,
      ...document.querySelectorAll(
        'dialog[open],.identity,.members,.portrait,.hero,.auth form,.home header',
      ),
    ]
      .filter((el) => el.scrollWidth - el.clientWidth > 2)
      .map((el) => [el.className, el.scrollWidth - el.clientWidth]),
  )
  assert.deepEqual(extra, [], name + ':' + JSON.stringify(extra))
  await p.screenshot({ path: root + '/' + name + '.png', animations: 'disabled' })
}
try {
  const key = randomUUID()
  const alice = await login(f, { name: 'lin_xia', nickname: '林夏', password: key }, 'register')
  const bob = await login(f, { name: 'zhou_zhou', nickname: '林夏', password: randomUUID() }, 'register')
  const uid = (await alice('/me')).user.id
  const project = (await alice('/projects', { name: '周末设计市集' })).id
  const P = '/projects/' + project
  await bob('/projects/join', await alice(P + '/invites', {}))
  await alice('/projects', { name: '未发布的提案' })
  const urls = await linkMap(f)
  const grant = await alice(P + '/agents', { name: '资料助手', preset: 'coordinate', days: 1 })
  const agent = client(f, grant.token)
  await agent.init()
  browser = await chromium.launch({ channel: process.env.ORBIT_BROWSER || 'chrome' })
  async function open(who, address, width = 1280) {
    const p = await browser.newPage({
      locale: 'zh-CN',
      colorScheme: 'light',
      viewport: { width, height: width < 500 ? 720 : 860 },
    })
    p.setDefaultTimeout(8500)
    p.on('pageerror', (e) => errors.push(e.message))
    if (who)
      await p.context().addCookies([{ url: f.address, name: 'orbit', value: who.cookie.split('=')[1] }])
    const url = urls.href('/' + address)
    if (who) await p.goto(url)
    else await openLogin(p, url)
    return p
  }
  const [a, b, signup] = await Promise.all([
    open(alice, ''),
    open(bob, project + '/settings/members'),
    open(undefined, 'login', 390),
  ])
  const panel = a.locator('.profile-page')
  await click(signup, '注册账号')
  await signup.locator('#username').fill('中文用户名')
  await signup.locator('#nickname').fill('👩‍💻栗子 🪐')
  await click(signup, '创建账号')
  await signup.getByText(/用户名须以英文/).waitFor()
  await screen(signup, 'register-error')
  await signup.locator('#username').fill('chestnut_3')
  await screen(signup, 'register')
  await signup.locator('#password').fill(randomUUID())
  await click(signup, '创建账号')
  await signup.locator('.home').waitFor()
  await signup.setViewportSize({ width: 320, height: 690 })
  const fallback = signup.locator('.home-profile .person-mark')
  await fallback.waitFor()
  assert.equal(await fallback.getAttribute('data-initial'), '👩‍💻')
  assert.equal(await fallback.getAttribute('aria-hidden'), 'true')
  assert.ok(await fallback.evaluate((el) => el.clientWidth >= 24 && el.clientHeight === el.clientWidth))
  await screen(signup, 'home-320')
  await signup.goto(f.address + '/?profile=' + uid)
  await signup.getByText('暂时无法查看此主页').waitFor()
  await signup.close()
  const members = b.locator('.person:not(.labels)')
  await members
    .filter({ hasText: '@lin_xia' })
    .getByRole('button', { name: /的主页/ })
    .click()
  await b.locator('.profile-page .shared').waitFor()
  assert.equal(await b.locator('.shared button').count(), 1)
  assert.equal(await btn(b, '编辑资料').count(), 0)
  assert.equal(await b.locator('.profile-page .hero .person-mark').getAttribute('data-initial'), '林')
  await homeAccount(a, '个人主页')
  await click(a, '编辑资料')
  const nick = panel.locator('#profile-nickname')
  const signature = panel.locator('#profile-signature')
  await nick.fill('👨‍👩‍👧‍👧'.repeat(31))
  assert.ok(await btn(a, '保存').isDisabled())
  await nick.fill('林夏 🪐')
  await signature.fill('产品设计师。喜欢徒步，也喜欢把复杂的事画清楚。')
  const canvas = createCanvas(512, 390),
    ctx = canvas.getContext('2d')
  ctx.fillStyle = '#d2e4e0'
  ctx.fillRect(0, 0, 512, 390)
  ctx.fillStyle = '#f2a251'
  ctx.beginPath()
  ctx.arc(318, 125, 52, 0, 2 * Math.PI)
  ctx.fill()
  for (const [color, x, y] of [
    ['#54998c', 190, 130],
    ['#244c49', 348, 182],
  ]) {
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.moveTo(-64, 398)
    ctx.lineTo(x, y)
    ctx.lineTo(610, 398)
    ctx.fill()
  }
  await panel
    .locator('input[type=file]')
    .setInputFiles({ name: '风景.png', mimeType: 'image/png', buffer: canvas.toBuffer('image/png') })
  await click(a, '放大')
  await a.locator('.crop canvas').press('ArrowRight')
  await screen(a, 'crop')
  await click(a, '使用头像')
  await panel.locator('img').waitFor()
  await screen(a, 'edit')
  await click(a, '保存')
  await panel.getByText('林夏 🪐', { exact: true }).waitFor()
  await b.locator('.profile-page .bio').getByText('产品设计师。', { exact: false }).waitFor()
  await b.locator('.profile-page img').evaluate((el) => el.decode())
  assert.equal((await agent('/members?q=' + encodeURIComponent('林夏'))).items.length, 2)
  const result = await agent('/members?q=@lin_xia')
  assert.deepEqual(result.items, [{ id: uid, name: 'lin_xia', nickname: '林夏 🪐' }])
  await screen(a, 'own')
  await screen(b, 'shared')
  await b.goBack()
  await b.locator('.profile-page').waitFor({ state: 'detached' })
  await urls.wait(b, '/' + project + '/settings/members')
  await b.getByLabel('搜索成员').fill('林夏 🪐')
  assert.equal(await members.count(), 1)
  await b.getByLabel('搜索成员').fill('')
  await screen(b, 'members')
  for (const w of [390, 320]) {
    await a.setViewportSize({ width: w, height: w === 390 ? 778 : 640 })
    await a.emulateMedia({ colorScheme: w === 390 ? 'dark' : 'light' })
    await screen(a, 'profile-' + w)
    await click(a, '编辑资料')
    await screen(a, 'edit-' + w)
    await click(a, '取消')
  }
  await click(a, '编辑资料')
  await signature.fill('暂不保存的签名')
  await a.goBack({ waitUntil: 'commit' })
  await click(a.getByRole('dialog', { name: '放弃修改？' }), '取消')
  assert.equal(await signature.inputValue(), '暂不保存的签名')
  const remote = await login(f, { name: 'lin_xia', password: key })
  const current = await remote('/profiles/' + uid)
  await remote(
    '/account/profile',
    { nickname: '小夏', signature: '移动端新签名', profileVersion: current.profileVersion },
    200,
    'PATCH',
  )
  await click(a, '保存')
  await panel.getByText(/其他设备更新/).waitFor()
  assert.equal(await signature.inputValue(), '暂不保存的签名')
  await click(a, '重新载入')
  await click(a, '放弃修改')
  await a.waitForFunction(() => document.querySelector('#profile-signature')?.value === '移动端新签名')
  await click(a, '移除')
  await click(a, '保存')
  await panel.getByText('小夏', { exact: true }).waitFor()
  await panel.locator('img').waitFor({ state: 'detached' })
  assert.equal(await panel.locator('.person-mark').getAttribute('data-initial'), '小')
  await a.reload()
  await a.locator('.profile-page').getByText('移动端新签名').waitFor()
  await a.goto(urls.href('/' + project + '/board'))
  await click(a, '展开侧栏')
  await click(a, '账号菜单')
  await click(a, '个人主页')
  await a.locator('.profile-page h3').getByText('小夏').waitFor()
  assert.deepEqual(errors, [])
  console.log(
    'PASS real Chrome registration, duplicate names, project privacy, crop and live profile, conflict recovery, history and avatar removal',
  )
} catch (e) {
  if (browser)
    for (const [i, c] of browser.contexts().entries())
      await c
        .pages()[0]
        ?.screenshot({ path: root + '/error-' + i + '.png' })
        .catch(() => {})
  throw e
} finally {
  await browser?.close()
  await f.cleanup()
}
