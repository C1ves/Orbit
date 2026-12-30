import { openLogin } from './open-login.mjs'
import assert from 'node:assert/strict'
import { randomUUID as key, randomBytes } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { hashPassword } from '../apps/api/src/password.ts'
import { digest } from '../apps/api/src/db.ts'
import { fixture } from './fixture.mjs'
import { homeAccount } from './home-actions.mjs'
import { select } from './select.mjs'

const directory = await mkdtemp(join(tmpdir(), 'orbit-dashboard-'))
const password = key()
process.env.ORBIT_UPLOADS = directory
process.env.PI_MODE = 'off'
process.env.NODE_ENV = 'test'
delete process.env.PI_FORCE_OFF
process.env.PI_TRUSTED_HOSTS = 'api.deepseek.com,api.example.org'
process.env.PI_MASTER_KEY = randomBytes(32).toString('base64')
process.env.ORBIT_ADMIN_PASSWORD_HASH = await hashPassword(password)
const errors = []
let phase = 'fixture'
let f, browser, page
const person = 'linxia'
const visitor = 'zhouzhou'
const name = '校园开放日网站 · 预约、讲座与无障碍访客接待'
const secondary = '校史馆展陈'
const grant = '内容校对助手'
const privateMarker = key()
const blocked = [
  password,
  privateMarker,
  process.env.PI_MASTER_KEY,
  process.env.ORBIT_ADMIN_PASSWORD_HASH,
]
const checkPrivate = (content) => assert.ok(blocked.every((v) => !content.includes(v)))
const button = (label) => page.getByRole('button', { name: label, exact: true })
const click = (label) => button(label).click()
const wait = (label) => button(label).waitFor()
const field = (label) => page.getByLabel(label, { exact: true })
const table = () => page.locator('table tbody tr')
const query = (sql, ...args) => f.db.query(sql, args)
const one = async (sql, ...args) => (await query(sql, ...args)).rows[0]
async function seed() {
  const headers = { origin: f.address, 'x-orbit': '1' }
  async function account(userName) {
    const request = await browser.newContext({ locale: 'zh-CN' })
    const post = async (path, data) => {
      const res = await request.request.post(f.address + '/api' + path, { headers, data })
      assert.ok(res.ok())
      return res.json()
    }
    await post('/auth/register', { name: userName, password: key() })
    const uid = (await one('SELECT id FROM users WHERE name=$1', userName)).id
    return { uid, post, request }
  }
  const owner = await account(person)
  const peer = await account(visitor)
  const p = (await owner.post('/projects', { name })).id
  const q = (await peer.post('/projects', { name: secondary })).id
  const upload = await owner.request.request.post(
    f.address + '/api/projects/' + p + '/files/upload?key=' + key(),
    {
      headers,
      multipart: {
        file: {
          name: privateMarker + '.md',
          mimeType: 'text/markdown',
          buffer: Buffer.from(privateMarker.repeat(512)),
        },
      },
    },
  )
  assert.ok(upload.ok())
  const retired = key()
  blocked.push(retired)
  await writeFile(join(directory, retired), Buffer.alloc(1536))
  await query('INSERT INTO file_cleanup(storage) VALUES ($1)', retired)
  await query(
    "INSERT INTO storage_days(project,day,bytes) SELECT $1,(now() AT TIME ZONE 'Asia/Shanghai')::date - days,bytes FROM (VALUES (8,2048),(5,8192),(3,14336)) AS d(days,bytes)",
    p,
  )
  await query('INSERT INTO project_members(project,uid) VALUES($1,$2)', p, peer.uid)
  await peer.post('/account/recovery', {})
  await peer.post('/account/heartbeat', {})
  await query(
    "WITH established AS (INSERT INTO users(name,password) SELECT '协作者-'||i,$1 FROM generate_series(1,21) AS g(i) RETURNING id) INSERT INTO user_security(uid) SELECT id FROM established",
    await hashPassword(key()),
  )
  await owner.post('/projects/' + p + '/tasks', {
    key: key(),
    title: privateMarker,
    assignee: null,
    description: privateMarker,
    acceptance: privateMarker,
    due: null,
  })
  await query(
    "INSERT INTO tasks(project,num,title,state) SELECT $1,i,$2,CASE WHEN i<=24 THEN 'done' ELSE 'todo' END FROM generate_series(2,32) AS g(i)",
    p,
    privateMarker,
  )
  for (const [day, project] of [
    [1, p],
    [2, p],
    [2, q],
    [4, p],
    [6, p],
    [6, q],
  ]) {
    await query(
      "INSERT INTO project_events(project,action,created) VALUES($1,'task.create',now()-$2::integer*interval '1 day')",
      project,
      day,
    )
  }
  const createGrant = async (label) => {
    const raw = digest(key()),
      hint = key()
    blocked.push(raw, hint)
    return (
      await one(
        "INSERT INTO agent_grants(project,uid,name,preset,scopes,owner_scope,fingerprint,hint,expires,last_used) VALUES($1,$2,$3,'read','{tasks:read}',false,$4,$5,now()+interval '1 day',now()) RETURNING id",
        p,
        peer.uid,
        label,
        raw,
        hint,
      )
    ).id
  }
  const first = await createGrant(grant)
  const second = await createGrant('归档核对助手')
  for (const [id, code] of [
    [first, 200],
    [first, 409],
    [second, 200],
  ]) {
    await query(
      "INSERT INTO agent_requests(request_id,agent,operation,status,duration,code) VALUES($1,$2,'advanceTask',$3,54,$4)",
      key(),
      id,
      code,
      code === 409 ? 'CONFLICT' : null,
    )
  }
  await query(
    "INSERT INTO ai_calls(uid,project,mode,skill,result,duration,tokens,searches) VALUES($1,$2,'live','chat','成功',712,150,1),($1,$2,'live','test','调用失败',129,NULL,0),($1,NULL,'live','chat','成功',900,25,0)",
    owner.uid,
    p,
  )
  return { p, q, owner, peer, first, second }
}

async function shot(label) {
  await page.evaluate(() => document.fonts.ready)
  await page.waitForFunction(() => !document.querySelector('.admin .spinner'))
  const safe = await page.evaluate(
    () =>
      ![...document.querySelectorAll('input[type=password],[data-private] input')].some(
        (el) => el.value,
      ) && !document.querySelector('canvas[data-private],.issued-codes'),
  )
  assert.ok(safe)
  const bounds = await page.evaluate(() => {
    const elements = document.querySelectorAll(
      '.admin main,.admin .wrap,.ops-table,.ops-drawer[open],.ops-confirm[open],.single-select,.admin aside,.ops-card',
    )
    return [...elements]
      .filter((el) => el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 2)
      .map((el) => el.tagName + ' ' + el.className)
  })
  if (bounds.length) console.error('overflow', label, bounds)
  assert.ok(bounds.length === 0)
  assert.ok(
    await page.evaluate(() =>
      [...document.querySelectorAll('[data-orbit-popup]:popover-open')].every((el) => {
        const b = el.getBoundingClientRect()
        return b.top >= -1 && b.left >= -1 && b.bottom <= innerHeight + 1 && b.right <= innerWidth + 1
      }),
    ),
  )
  checkPrivate(await page.locator('body').innerText())
  await page.screenshot({ path: 'test-results/dashboard/' + label + '.png', animations: 'disabled' })
}
async function viewport(
  width,
  height = width < 500 ? 740 : 900,
  theme = width < 500 ? 'dark' : 'light',
) {
  await page.setViewportSize({ width, height })
  await page.emulateMedia({ colorScheme: theme })
}
async function open(label) {
  if (page.viewportSize().width > 900) await click(label)
  else await select(page, '管理分区', label)
  await page.getByRole('heading', { level: 1, name: label, exact: true }).waitFor()
}
async function openUser(username) {
  await field('搜索用户名或 ID').fill(username)
  // The unfiltered list can still contain the user while the search is debounced.
  await page.waitForURL((url) => url.searchParams.get('q') === username)
  await click('查看' + username)
  await page.locator('.record-id h3').getByText(username, { exact: true }).waitFor()
}
async function desktopHeader() {
  await page.evaluate(() => document.documentElement.classList.add('desktop-window'))
  for (const width of [1376, 901, 900, 680]) {
    await viewport(width, width === 1376 ? 920 : 480, width === 1376 ? 'dark' : 'light')
    await page.evaluate((large) => {
      const root = document.documentElement
      root.style.fontSize = large ? '125%' : ''
      if (large) root.dataset.font = 'larger'
    }, width !== 1376)
    await shot('desktop-' + width)
    const tools = await page.locator('.admin-exit').boundingBox()
    const left = await page.locator(width > 900 ? '.admin .brand' : '.admin-navigation').boundingBox()
    // The host reserves the last 204px and uses empty space on .admin for dragging.
    assert.ok(Math.round(tools.x + tools.width) <= width - 204)
    const gap = (left.x + left.width + tools.x) / 2
    assert.ok(await page.evaluate((x) => document.elementFromPoint(x, 32)?.matches('.admin'), gap))
    assert.ok(Math.abs(tools.y + tools.height / 2 - 32) < 1)
    assert.equal((await page.locator('.admin-page').boundingBox()).y, 64)
    assert.ok(
      await page.locator('.admin-page').evaluate((el) => {
        const box = el.getBoundingClientRect()
        return [box.left + 1, box.right - 1].every((x) =>
          [box.top + 1, box.bottom - 1].every((y) => !el.contains(document.elementFromPoint(x, y))),
        )
      }),
    )
  }
  await page.evaluate(() => {
    const root = document.documentElement
    root.classList.remove('desktop-window')
    root.style.fontSize = ''
    delete root.dataset.font
  })
}
async function close() {
  await click('关闭详情')
  await page.locator('.ops-drawer').waitFor({ state: 'detached' })
}
async function action(label, reason = '运维演练') {
  await click(label)
  await select(page, '处置原因', reason)
  await click('确认' + label)
  await page.locator('.ops-confirm').waitFor({ state: 'detached' })
}
async function projectAction(label, candidate) {
  await click(label)
  if (candidate) await select(page, '接任人', candidate)
  await field('处置原因').fill('项目交接演练与恢复验证')
  await click('确认' + label)
  await page.locator('.ops-confirm').waitFor({ state: 'detached' })
}
async function recordBounds(width, font) {
  await viewport(width, 620)
  await page.evaluate(async (value) => {
    document.documentElement.style.fontSize = value
    await document.fonts.ready
    await new Promise(requestAnimationFrame)
    await new Promise(requestAnimationFrame)
  }, font)
  const issues = await page.evaluate(() => {
    const nodes = document.querySelectorAll(
      '.admin main, .admin .wrap, .ops-table, .record-head, .record-id, .record-actions button, .record-layout, .record-side, .record-content, .relation-projects, .record-metrics, .ops-confirm[open], .ops-confirm .modal, .ops-confirm footer',
    )
    return [...nodes]
      .filter((el) => el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 2)
      .map((el) => [el.className, el.clientWidth, el.scrollWidth])
  })
  if (issues.length) console.error('Record layout', width, font, issues)
  assert.deepEqual(issues, [])
}
async function checkRelatedRecords(peer, grantId) {
  const projectName = '航天资料归档-' + 'Interoperability'.repeat(5) + '-第九次审阅'
  const more = []
  for (let i = 0; i < 6; i++) more.push((await peer.post('/projects', { name: projectName })).id)
  await open('用户管理')
  await openUser(visitor)
  const search = field('搜索关联项目')
  await search.waitFor()
  const initial = page.url()
  const segment = page.locator('.relationships button').filter({ hasText: '拥有' })
  await segment.click()
  await search.fill('第九次')
  await click('还有 2 个项目')
  const id = more[0]
  const expand = button('展开完整项目名称，项目 #' + id)
  await expand.click()
  assert.equal(
    await page.locator('.relation-projects .show-name .project-name').textContent(),
    projectName,
  )
  for (const [width, font] of [
    [1280, '100%'],
    [970, '125%'],
    [760, '112.5%'],
    [560, '93.75%'],
    [320, '125%'],
  ]) {
    await recordBounds(width, font)
  }
  await click('收起项目名称，项目 #' + id)
  const trigger = page.locator('[data-relation="projects-' + id + '"]')
  await trigger.focus()
  await page.keyboard.press('Enter')
  await page.getByRole('dialog', { name: '项目详情', exact: true }).waitFor()
  await wait('归档项目')
  assert.equal(await page.locator('.record-id h3').textContent(), projectName)
  await recordBounds(320, '125%')
  await recordBounds(975, '125%')
  await click('归档项目')
  await field('处置原因').waitFor()
  await recordBounds(320, '125%')
  await page.keyboard.press('Escape')
  await page.locator('.ops-confirm').waitFor({ state: 'detached' })
  assert.ok(await button('归档项目').evaluate((e) => document.activeElement === e))
  await page.keyboard.press('Escape')
  await page.waitForURL(initial)
  await trigger.waitFor()
  assert.equal(await search.inputValue(), '第九次')
  assert.equal(await segment.getAttribute('aria-pressed'), 'true')
  assert.ok(await trigger.evaluate((e) => document.activeElement === e))
  const agent = page.locator('[data-relation="agents-' + grantId + '"]')
  await agent.click()
  await wait('撤销授权')
  await recordBounds(320, '125%')
  await click('关闭详情')
  await page.waitForURL(initial)
  await agent.waitFor()
  assert.ok(await agent.evaluate((e) => document.activeElement === e))
  await recordBounds(1280, '')
  await close()
  assert.equal(await field('搜索用户名或 ID').inputValue(), visitor)
}
async function run() {
  f = await fixture()
  browser = await chromium.launch({ channel: process.env.ORBIT_BROWSER || 'chrome' })
  phase = 'seed'
  const { p, peer, first, second } = await seed()
  page = await browser.newPage({
    locale: 'zh-CN',
    viewport: { width: 1440, height: 900 },
    reducedMotion: 'reduce',
    colorScheme: 'light',
  })
  page.setDefaultTimeout(6500)
  page.on('pageerror', () => errors.push(phase))
  page.on('response', async (event) => {
    if (!event.url().startsWith(f.address + '/api/admin')) return
    if (event.status() >= 500) errors.push(phase)
    try {
      checkPrivate(await event.text())
    } catch (e) {
      if (e?.name === 'AssertionError') errors.push('privacy')
    }
  })
  phase = 'sign-in'
  await openLogin(page, f.address)
  await field('用户名').fill('admin')
  await field('密码').fill(password)
  await click('登录')
  await homeAccount(page, '平台管理')
  phase = 'overview'
  await page.locator('.metrics').waitFor()
  await page.locator('.overview-state strong').first().waitFor()
  await page.locator('.ops-cleanup').filter({ hasText: '1.5 KB' }).waitFor()
  assert.ok((await page.locator('.metrics section').count()) === 4)
  assert.ok(!(await button('模型管理').count()))
  await desktopHeader()
  for (const width of [1440, 1280, 1024, 390, 320]) {
    await viewport(width)
    await shot('overview-' + width)
  }
  await field('管理分区').click()
  await page.getByRole('option', { name: '安全策略' }).waitFor()
  await shot('navigation-mobile')
  await page.keyboard.press('Escape')
  await select(page, '统计时间', '近 30 天')
  await page.locator('.trend-bars button').nth(29).waitFor()
  await page.locator('.ops-trend').scrollIntoViewIfNeeded()
  await page.waitForFunction(() => document.querySelector('.trend-bars')?.scrollLeft > 0)
  await shot('trend-mobile')
  await viewport(1280)
  await viewport(1280, 900, 'dark')
  await page.locator('.admin main').evaluate((el) => (el.scrollTop = 0))
  await shot('overview-dark')
  await viewport(1280)
  await page.locator('.trend-bars button').nth(29).waitFor()
  await page.locator('.trend-bars button').last().click()
  await page.locator('.ops-filter-labels').waitFor()
  assert.ok(page.url().includes('day='))
  await page.goBack()
  await page.locator('.trend-bars button').nth(29).waitFor()
  await select(page, '趋势指标', '存储占用')
  await page.locator('.trend-bars button:disabled').first().waitFor()
  await page.mouse.move(0, 0)
  await shot('storage-gaps')
  await select(page, '趋势指标', '活跃用户')
  await page.locator('.trend-bars button').last().focus()
  await page.keyboard.press('ArrowLeft')
  assert.ok(
    await page
      .locator('.trend-bars button')
      .nth(28)
      .evaluate((el) => document.activeElement === el),
  )
  await select(page, '统计时间', '近 7 天')
  await page.waitForFunction(() => document.querySelectorAll('.trend-bars button').length === 7)
  await button('注册用户 23').click()
  await page.locator('.directory-users .directory-item').first().waitFor()
  phase = 'users'
  await shot('users')
  assert.equal(await page.locator('.directory-users .directory-item').count(), 20)
  await click('表格视图')
  await table().first().waitFor()
  assert.equal(await table().count(), 20)
  await click('卡片视图')
  await page.locator('.directory-users').waitFor()
  await click('下一页')
  await wait('查看' + person)
  await click('查看' + visitor)
  await wait('发起密码重置')
  const originRecord = page.url()
  await button('下一个用户').focus()
  await page.keyboard.press('ArrowRight')
  await page.locator('.record-id h3').getByText(person, { exact: true }).waitFor()
  assert.ok(await button('上一个用户').evaluate((el) => document.activeElement === el))
  await page.keyboard.press('ArrowLeft')
  await page.waitForURL(originRecord)
  await page.locator('.record-id h3').getByText(visitor, { exact: true }).waitFor()
  await shot('user-detail')
  await viewport(320)
  await shot('user-mobile')
  await page.goBack()
  await wait('查看' + person)
  assert.ok(await button('查看' + visitor).evaluate((el) => document.activeElement === el))
  assert.ok(page.url().includes('page=2'))
  await click('筛选 1')
  await select(page, '在线情况', '在线')
  await wait('查看' + visitor)
  await shot('filters-mobile')
  await viewport(1280)
  await openUser(visitor)
  await action('发起密码重置', '本人申请')
  assert.ok(
    (await one('SELECT reset_expires>now() AS valid FROM user_security WHERE uid=$1', peer.uid)).valid,
  )
  await close()
  phase = 'scoped agent revocation'
  await open('Agent 授权')
  await wait('查看' + grant)
  await page.locator('.directory-agents').waitFor()
  await shot('agents')
  await click('查看' + grant)
  await wait('撤销授权')
  await viewport(390)
  await shot('grant-detail')
  await action('撤销授权', '账号安全')
  assert.ok(
    (await one('SELECT revoked IS NOT NULL AS revoked FROM agent_grants WHERE id=$1', first)).revoked,
  )
  assert.ok(
    !(await one('SELECT revoked IS NOT NULL AS revoked FROM agent_grants WHERE id=$1', second)).revoked,
  )
  assert.ok((await peer.request.request.get(f.address + '/api/me')).ok())
  await close()
  phase = 'high impact account confirmation'
  await viewport(1280)
  await open('用户管理')
  await openUser(person)
  await wait('停用账号')
  await query(
    "UPDATE sessions SET reauthenticated=now()-interval '6 min' WHERE uid=(SELECT id FROM users WHERE reserved)",
  )
  await click('停用账号')
  await field('当前密码').waitFor()
  await shot('disable')
  await viewport(320)
  await field('处置原因').click()
  await page.getByRole('option', { name: '岗位变更' }).waitFor()
  await shot('disable-reason')
  await page.keyboard.press('Escape')
  await viewport(1280)
  await select(page, '处置原因', '岗位变更')
  await field('当前密码').fill(password)
  await click('确认停用账号')
  await wait('恢复账号')
  await close()
  phase = 'project management'
  await open('项目管理')
  await wait('查看' + name)
  await page.locator('.directory-projects').waitFor()
  await shot('projects')
  await click('表格视图')
  await table().first().waitFor()
  await click('卡片视图')
  await click('查看' + name)
  await wait('发起异常交接')
  await shot('project-detail')
  await viewport(320)
  const meter = page.getByRole('progressbar', { name: '文件占用' })
  await meter.scrollIntoViewIfNeeded()
  assert.equal(await meter.getAttribute('aria-valuemax'), String(5 * 1024 ** 3))
  await shot('project-mobile')
  await click('扩容存储')
  const capacity = field('新容量上限（GB）')
  await capacity.fill('5')
  assert.ok(await button('确认扩容存储').isDisabled())
  await capacity.fill('8')
  await shot('expand-storage')
  await click('确认扩容存储')
  await page.locator('.ops-confirm').waitFor({ state: 'detached' })
  await page.locator('[role=progressbar][aria-valuemax="' + 8 * 1024 ** 3 + '"]').waitFor()
  await projectAction('发起异常交接', visitor)
  await wait('取消交接')
  assert.ok(
    (await one("SELECT count(*)::int AS n FROM handovers WHERE project=$1 AND status='pending'", p))
      .n === 1,
  )
  await projectAction('取消交接')
  await wait('发起异常交接')
  await projectAction('归档项目')
  await wait('恢复项目')
  await projectAction('恢复项目')
  await wait('归档项目')
  await close()
  phase = 'mobile navigation'
  await open('用户管理')
  await openUser(person)
  await action('恢复账号')
  await wait('停用账号')
  await action('授予平台管理员')
  await wait('撤销平台管理员')
  await action('撤销平台管理员')
  await wait('授予平台管理员')
  await action('使会话失效')
  await close()
  phase = 'audit'
  await open('操作审计')
  await table().first().waitFor()
  await shot('audit-mobile')
  await viewport(1280)
  await shot('audit')
  phase = 'Pi aggregate'
  await open('Pi 用量')
  await table().first().waitFor()
  await shot('usage')
  assert.ok((await page.locator('.pi-summary').getByText('3', { exact: true }).count()) === 1)
  await click('Token')
  const slot = page.locator('.pi-summary .bars button').last()
  await slot.focus()
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('Enter')
  await page.getByText('该时段暂无调用').waitFor()
  await slot.click()
  await table().first().waitFor()
  await click('清除时段筛选')
  assert.equal(new URLSearchParams(page.url().split('?').at(-1)).has('sliceFrom'), false)
  await select(page, '结果筛选', '失败')
  await page.waitForFunction(() => document.querySelectorAll('table tbody tr').length === 1)
  await viewport(390)
  await shot('usage-mobile')
  await viewport(320)
  await shot('usage-compact')
  phase = 'policy'
  await open('安全策略')
  await click('模型接收方 2 / 2 个主机')
  await shot('policy-mobile')
  await field('沿用部署者允许的全部主机').uncheck()
  await field('api.example.org').uncheck()
  await click('应用范围')
  await click('保存范围')
  await wait('模型接收方 1 / 2 个主机')
  await viewport(1280)
  await shot('policy')
  await page.getByRole('switch', { name: '全站 Pi' }).click()
  await click('允许使用')
  await page.locator('[role=switch][aria-checked=true]').waitFor()
  phase = 'partial outage'
  await page.route('**/api/admin/overview?*', (route) => route.abort(), { times: 1 })
  await open('平台概览')
  await wait('重试')
  await page.locator('.metrics').waitFor()
  await shot('partial-outage')
  await click('重试')
  await page.locator('.overview-state strong').nth(2).waitFor()
  phase = 'related records, large text and nested Escape'
  await checkRelatedRecords(peer, second)
  assert.ok(!errors.length)
  console.log(
    'PASS platform drill-down, filters, pages, one grant revocation, recovery request, account interventions, project handover and archive, audit, Pi policy',
  )
}
try {
  await run()
} catch (e) {
  const lines = (String(e?.stack).match(/dashboard\.mjs:\d+/g) || []).slice(0, 4)
  console.error('FAIL', phase, e?.name, lines, errors)
  process.exitCode = 1
} finally {
  await browser?.close()
  await f?.cleanup()
  await rm(directory, { recursive: true, force: true })
}
