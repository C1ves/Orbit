import { openLogin } from './open-login.mjs'
import assert from 'node:assert/strict'
import { randomUUID as key } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { login } from './pi-session.mjs'
import { button, signIn } from './windows-session.mjs'

const dir = await mkdtemp(join(tmpdir(), 'orbit-home-'))
process.env.ORBIT_UPLOADS = dir
process.env.PI_FORCE_OFF = '1'
const { fixture } = await import('./fixture.mjs')
let f, browser
try {
  f = await fixture()
  const credentials = { name: 'harbor', password: key() }
  const host = { name: 'hosted', password: key() }
  const a = await login(f, host, 'register')
  const b = await login(f, credentials, 'register')
  const uid = (await b('/me')).user.id
  const joinProject = async (name) => {
    const path = '/projects/' + (await a('/projects', { name })).id
    await b('/projects/join', await a(path + '/invites', {}))
    return path
  }
  const first = await joinProject('春季读书会')
  const hidden = '/projects/' + (await a('/projects', { name: '其他团队' })).id
  browser = await chromium.launch({ channel: process.env.ORBIT_BROWSER || 'chrome' })
  const p = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1140, height: 760 } })
  p.setDefaultTimeout(7000)
  const errors = []
  p.on('pageerror', (e) => errors.push(e.name))
  await p.addInitScript(() => {
    window.homeEvents = []
    window.homeStreams = 0
    window.EventSource = class extends EventSource {
      constructor(url, options) {
        super(url, options)
        if (new URL(url, location.href).searchParams.has('home')) {
          this.addEventListener('open', () => window.homeStreams++)
          this.addEventListener('home', (e) => window.homeEvents.push(e.data))
        }
      }
    }
  })
  await openLogin(p, f.address)
  await signIn(p, credentials)
  await p.waitForFunction(() => window.homeStreams > 0)
  await p.locator('.project-card .materials').waitFor()
  const create = (base, title, assignee) => a(base + '/tasks', { key: key(), title, assignee })
  const count = () => p.evaluate(() => window.homeEvents.length)
  const before = await count()
  await create(hidden, '私有工作', null)
  await p.waitForTimeout(600)
  assert.equal(await count(), before, 'no signals from inaccessible projects')
  const title = '核对春季书单中的作者和出版日期'
  await create(first, title, uid)
  const nav = (tab) => p.locator('[data-section="' + tab + '"]')
  const directory = () => nav('projects').click()
  const pending = () => nav('agenda').click()
  const messages = () => nav('inbox').click()
  const agenda = p.locator('.full-agenda')
  await p.getByText('已完成 0 / 1', { exact: true }).waitFor()
  assert.equal(await p.getByText(title, { exact: true }).count(), 0)
  assert.equal(await nav('inbox').getAttribute('aria-description'), null)
  await pending()
  await agenda.getByText(title, { exact: true }).waitFor()
  // Simulate a slow uplink. A second task signal must queue a single follow-up,
  // without starving the first response or opening parallel reads.
  const endpoint = '**/api/me/agenda'
  const held = Promise.withResolvers()
  let reads = 0
  await p.route(endpoint, async (route) => {
    if (++reads === 1) await held.promise
    await route.continue()
  })
  const edit = async () => {
    const n = await count()
    const item = await create(first, '待整理资料', null)
    await p.waitForFunction((n) => window.homeEvents.length > n, n)
    return item
  }
  try {
    const read = p.waitForRequest((req) => req.url().endsWith('/me/agenda'))
    const one = await edit()
    await read
    const two = await edit()
    await p.waitForTimeout(300)
    assert.equal(reads, 1)
    assert.ok(one.id !== two.id)
  } finally {
    held.resolve()
  }
  await p.waitForResponse((r) => reads === 2 && r.url().endsWith('/me/agenda'))
  assert.equal(reads, 2)
  await p.unroute(endpoint)
  await p.route(endpoint, (r) => r.fulfill({ status: 503, json: { message: '暂时不可用' } }))
  await edit()
  const retry = button(agenda, '重试')
  await retry.waitFor()
  assert.equal(await agenda.locator('.agenda-task').count(), 0)
  await p.unroute(endpoint)
  await retry.click()
  await p.getByText(title, { exact: true }).waitFor()
  const openTasks = (await a(first + '/board')).tasks
  for (const item of openTasks)
    await a(first + '/tasks/' + item.id, { version: item.version }, 200, 'DELETE')
  await agenda.getByText('当前没有待办').waitFor()
  await directory()
  await p.locator('.project-card .materials').waitFor()
  const message = '下周读第二章'
  await a(first + '/messages', { key: key(), body: '@harbor，' + message })
  await p.locator('[data-section=inbox][aria-description*="1 条提到我"]').waitFor()
  assert.equal(await p.getByText(message, { exact: false }).count(), 0)
  const second = await joinProject('翻译资料')
  await p.locator('.project-card').nth(1).waitFor()
  assert.equal(await p.locator('.project-tools').count(), 0)
  await messages()
  const excerpt = p.locator('.inbox-item').filter({ hasText: message })
  assert.match(await excerpt.innerText(), /@我/)
  assert.ok(!(await excerpt.innerText()).includes('@harbor'))
  await directory()
  const upload = new FormData()
  upload.append('file', new Blob([key()]), '译本.自定义')
  const res = await fetch(f.address + '/api' + second + '/files/upload?key=' + key(), {
    method: 'POST',
    body: upload,
    headers: { origin: f.address, cookie: a.cookie, 'x-orbit': '1', 'x-orbit-tab': a.tab },
  })
  assert.equal(res.status, 200)
  await p.getByText('1 个文件', { exact: true }).waitFor()
  assert.equal(await p.getByText('译本.自定义', { exact: true }).count(), 0)
  await pending()
  await agenda.getByText('当前没有待办').waitFor()
  await p.context().setOffline(true)
  await p.waitForFunction(() => !navigator.onLine)
  const change = '离线期间分配的任务'
  await create(first, change, uid)
  await p.context().setOffline(false)
  await p.getByText(change, { exact: true }).waitFor()
  await directory()
  await a(second + '/archive', { version: 1 })
  await p.getByRole('group', { name: '项目状态' }).waitFor()
  await p.locator('.project-filters button').last().click()
  await p.getByText('已归档 · 只读').waitFor()
  await a(second + '/restore', { version: 2 })
  await p.locator('.project-filters').waitFor({ state: 'hidden' })
  assert.equal(await p.locator('.project-card').count(), 2)
  const events = await p.evaluate(() => window.homeEvents)
  assert.ok(events.length >= 3 && events.every((item) => item === '{}'))
  // Two projects can share a name and task titles. Keep the destination visible
  // when switching from a filtered directory, and never attribute a mention to a later author.
  const duplicate = await joinProject('春季读书会')
  const tag = (path) => '项目 #' + path.split('/').at(-1)
  const taskSource = agenda.locator('.agenda-task').first().locator('.compact-id')
  const mentionLink = p.locator('.inbox-item[data-mention]').filter({ hasText: message })
  await button(p, '项目操作，' + tag(duplicate)).waitFor()
  await messages()
  await button(p, '提到我').click()
  await mentionLink.getByText('#' + first.split('/').at(-1), { exact: true }).waitFor()
  await pending()
  await taskSource.waitFor()
  assert.equal(await taskSource.innerText(), tag(first))
  await a(duplicate + '/tasks', { key: key(), title: change, assignee: uid, due: '2025-01-03' })
  await agenda.locator('time[datetime="2025-01-03"]').waitFor()
  assert.equal(await taskSource.innerText(), tag(duplicate))
  await directory()
  await p.getByRole('searchbox').fill('#' + first.split('/').at(-1))
  assert.equal(await p.locator('.project-card').count(), 1)
  await p.locator('.project-card').getByText(tag(first), { exact: true }).waitFor()
  await button(p, '清空搜索').click()
  await pending()
  await agenda.locator('.agenda-task').nth(1).waitFor()
  assert.deepEqual(await agenda.locator('.compact-id').allInnerTexts(), [tag(duplicate), tag(first)])
  for (const width of [1280, 820, 540, 390, 320]) {
    await p.setViewportSize({ width, height: 760 })
    await p.evaluate(() => {
      document.documentElement.style.fontSize = '125%'
    })
    const overlaps = await p.evaluate(async () => {
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
      return [
        ...document.querySelectorAll(
          'html,.home-band,.home-pane,.home-links,.compact-id,.agenda-meta,.agenda-task,.agenda-content',
        ),
      ]
        .filter((el) => el.scrollWidth > el.clientWidth + 2)
        .map((el) => el.className)
    })
    assert.deepEqual(overlaps, [], 'duplicate names and 125% text, width ' + width)
  }
  await p.setViewportSize({ width: 1140, height: 760 })
  await p.evaluate(() => {
    document.documentElement.style.fontSize = ''
  })
  const c = await login(f, { name: 'laterwriter', password: key() }, 'register')
  await c('/projects/join', await a(first + '/invites', {}))
  await c(first + '/messages', { key: key(), body: '后续消息与先前的提及无关' })
  await messages()
  const latest = p.locator('.inbox-item').filter({ hasText: '后续消息与先前的提及无关' })
  await latest.waitFor()
  assert.equal(await latest.getAttribute('aria-description'), '1 条提到我')
  assert.doesNotMatch(await latest.innerText(), /@我/)
  await button(p, '提到我').click()
  assert.doesNotMatch(await mentionLink.innerText(), /laterwriter|后续消息/)
  assert.ok((await mentionLink.innerText()).includes('#' + first.split('/').at(-1)))
  console.log(
    'PASS identical project and task names, source IDs, late author, project search and 125% text',
  )
  // Keep the reader's place when a teammate inserts an earlier task.
  // Paging by the number of unique rows alone would stick at 81 of 82.
  await f.db.query(
    "INSERT INTO tasks(project,num,title,assignee) SELECT $1,100+i,'待研读资料 '||i,$2 FROM generate_series(1,78) AS batch(i)",
    [Number(first.split('/').at(-1)), uid],
  )
  const ready = (n) =>
    agenda
      .locator('h1 span')
      .filter({ hasText: new RegExp('^' + n + '$') })
      .waitFor()
  const rows = agenda.locator('.agenda-task')
  const more = button(agenda, '加载更多')
  const openTwoPages = async () => {
    if (!(await agenda.count())) await pending()
    await rows.nth(39).waitFor()
    await more.click()
    await rows.nth(79).waitFor()
    await more.scrollIntoViewIfNeeded()
  }
  const currentIds = () => rows.evaluateAll((els) => els.map((el) => Number(el.dataset.task)))
  async function allIds() {
    const ids = []
    for (let offset = 0; offset < 120; offset += 40) {
      const items = (await b('/me/agenda?offset=' + offset)).items
      ids.push(...items.map((row) => row.id))
    }
    return ids
  }
  await create(duplicate, '准备明天的读书会', uid)
  await pending()
  await ready(81)
  await openTwoPages()
  const anchored = rows.nth(76)
  const anchor = await anchored.getAttribute('data-task')
  const position = () =>
    agenda.locator('[data-task="' + anchor + '"]').evaluate((e) => e.getBoundingClientRect().top)
  const top = await position()
  const old = await currentIds()
  const prev = await count()
  const inserted = await a(duplicate + '/tasks', {
    key: key(),
    title: '优先补充注释',
    assignee: uid,
    due: '2024-08-03',
  })
  await p.waitForFunction((n) => window.homeEvents.length > n, prev)
  assert.deepEqual(await currentIds(), old)
  await more.click()
  await rows.nth(81).waitFor()
  assert.ok(Math.abs((await position()) - top) < 2)
  assert.deepEqual(await currentIds(), await allIds())
  assert.equal(await more.count(), 0)
  await ready(82)
  // A completion may reach the API before the invalidation reaches the tab.
  await directory()
  await openTwoPages()
  await f.db.query("UPDATE tasks SET state='done' WHERE id=$1", [inserted.id])
  await more.click()
  await more.waitFor({ state: 'detached' })
  assert.deepEqual(await currentIds(), await allIds())
  assert.equal(await rows.count(), 81)
  await directory()
  await pending()
  await ready(81)
  console.log('PASS paginated agenda, stable reader position, concurrent insertion and completion')
  await directory()
  const switchTo = async (route) => {
    await button(p, '项目操作，' + tag(second)).click()
    await p.locator('.destinations [data-destination="' + route + '"]').click()
  }
  await switchTo('files')
  await p.getByText('译本.自定义', { exact: true }).first().waitFor()
  await button(p, '回到个人空间').click()
  await switchTo('doc')
  await p.locator('article .cm-content').first().waitFor()
  assert.deepEqual(errors, [])
  console.log(
    'PASS authorized refresh signals, independent agenda, file totals, inbox, reconnection and filters',
  )
  // Keep the open agenda current without changing the server or a second user's clock.
  const titleAtMidnight = '整理新年书单'
  await a(hidden + '/tasks', {
    key: key(),
    title: titleAtMidnight,
    assignee: (await a('/me')).user.id,
    due: '2027-01-01',
  })
  const home = await browser.newPage({ locale: 'zh-CN', timezoneId: 'Asia/Shanghai' })
  home.setDefaultTimeout(8000)
  home.on('pageerror', (e) => errors.push(e.name))
  await home.clock.install({ time: new Date('2026-12-31T23:59:25+08:00') })
  await openLogin(home, f.address)
  await signIn(home, host)
  await button(home, '待办任务').click()
  const due = home.locator('.agenda-task time')
  const checkDay = async (section, label) => {
    await home.locator('.agenda-list h2').filter({ hasText: section }).waitFor()
    assert.deepEqual(await due.allInnerTexts(), [label])
    assert.equal(await due.getAttribute('datetime'), '2027-01-01')
  }
  await checkDay('接下来', '明天截止')
  await home.clock.fastForward(65_000)
  await checkDay('今天截止', '今天')
  await home.clock.fastForward(86_400_000)
  await checkDay('已逾期', '逾期 1 天')
  await home.locator('.agenda-task').filter({ hasText: titleAtMidnight }).click()
  await home.locator('.inspector').getByText(titleAtMidnight, { exact: true }).first().waitFor()
  assert.deepEqual(errors, [])
  console.log('PASS year change, deadlines in an open agenda and direct navigation after midnight')
} finally {
  await browser?.close()
  await f?.cleanup()
  await rm(dir, { recursive: true, force: true })
}
