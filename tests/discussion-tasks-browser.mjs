import assert from 'node:assert/strict'
import { randomUUID as key } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { fixture } from './fixture.mjs'
import { login } from './pi-session.mjs'
import { linkMap } from './urls.mjs'

process.env.ORBIT_UPLOADS = await mkdtemp(join(tmpdir(), 'orbit-discussion-task-ui-'))
process.env.PI_FORCE_OFF = '1'
const f = await fixture()
const errors = []
const submissions = []
let browser
const button = (page, name) => page.getByRole('button', { name, exact: true })
const dialog = (page) => page.getByRole('dialog', { name: '从消息创建任务', exact: true })
const row = (page, id) => page.locator('li[data-message-id="' + id + '"]')
async function open(api, url) {
  const context = await browser.newContext({ locale: 'zh-CN', viewport: { width: 1366, height: 850 } })
  const [name, value] = api.cookie.split('=')
  await context.addCookies([{ name, value, url: f.address }])
  const page = await context.newPage()
  page.setDefaultTimeout(9000)
  page.on('pageerror', (e) => errors.push(e.message.slice(0, 150)))
  page.on('response', (r) => {
    if (r.status() >= 500) errors.push('HTTP ' + r.status())
  })
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().endsWith('/tasks')) submissions.push(r.postDataJSON())
  })
  await page.goto(url)
  return page
}
async function convert(page, id) {
  const message = row(page, id)
  await message.hover()
  await button(message, '更多消息操作').click()
  await button(message, '转为任务').click()
  await dialog(page).waitFor()
}
async function checkLayout(page, narrow) {
  await page.setViewportSize(narrow ? { width: 320, height: 668 } : { width: 1366, height: 850 })
  await page.emulateMedia({
    colorScheme: narrow ? 'dark' : 'light',
    reducedMotion: narrow ? 'reduce' : 'no-preference',
  })
  const errors = await page.evaluate(async (large) => {
    document.documentElement.style.fontSize = large ? '125%' : ''
    await document.fonts.ready
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
    const selectors =
      'dialog[open],.modal,.task-form,.task-form footer,.task-fields,.discussion-source,.discussion-materials,.discussion-materials>div,.detail,.facts,.discussion-reference'
    return [...document.querySelectorAll(selectors)]
      .filter((node) => node.clientWidth && node.scrollWidth > node.clientWidth + 2)
      .map((node) => node.className + ': ' + node.scrollWidth + ' / ' + node.clientWidth)
  }, narrow)
  assert.deepEqual(errors, [])
}
try {
  browser = await chromium.launch({ channel: process.env.ORBIT_BROWSER || 'chrome' })
  const owner = await login(f, { name: 'owner', password: key() }, 'register')
  const author = await login(
    f,
    { name: 'reporter', nickname: '图书馆联合开放日的接待联络员', password: key() },
    'register',
  )
  const project = (await owner('/projects', { name: '联合开放日' })).id
  const root = '/projects/' + project
  const room = root + '/messages'
  const path = '/' + project + '/discussion'
  await author('/projects/join', { code: (await owner(root + '/invites', {})).code })
  const task = await owner(root + '/tasks', { key: key(), title: '联系接待团队' })
  const doc = await owner(root + '/resources', {
    key: key(),
    kind: 'doc',
    name: '接待手册' + '手册'.repeat(35),
    content: '# 集合地点',
  })
  const filename = '开放日 · 路线备份.tar.gz'
  const upload = async (text, options = {}) => {
    const body = new FormData()
    body.set('file', new Blob([text]), filename)
    const response = await fetch(
      f.address + '/api' + root + '/files/upload?' + new URLSearchParams({ key: key(), ...options }),
      { method: 'POST', headers: { origin: f.address, cookie: owner.cookie, 'x-orbit': '1' }, body },
    )
    assert.equal(response.status, 200)
    return response.json()
  }
  const file = await upload('first')
  const refs = [
    { kind: 'doc', id: doc.id },
    { kind: 'file', id: file.id },
    { kind: 'task', id: task.id },
  ]
  const post = (body, refs) => author(room, { key: key(), body, refs })
  const withdraw = ({ id, version }) => author(room + '/' + id, { version }, 200, 'DELETE')
  const prefix = '方案'.repeat(89) + '一'
  const m = await post(prefix + '🗺️\n先讨论路线，再安排人手。', refs)
  const urls = await linkMap(f)
  const a = await open(owner, urls.href(path))
  const b = await open(author, urls.href(path))
  const form = dialog(a)
  const title = form.getByLabel('任务名称', { exact: true })
  const description = form.getByLabel('描述', { exact: true })
  const confirm = button(form, '确认创建')
  await convert(a, m.id)
  assert.equal(await title.inputValue(), prefix)
  assert.equal(await description.inputValue(), m.body)
  assert.equal(await form.locator('.reference-label').count(), 3)
  await checkLayout(a, true)
  await checkLayout(a, false)
  await title.press('Enter')
  assert.ok(await description.evaluate((element) => element === document.activeElement))
  await button(form, '取消').click()
  await form.waitFor({ state: 'hidden' })
  assert.equal(submissions.length, 0)
  assert.equal((await owner(root + '/board')).tasks.length, 1)
  await convert(a, m.id)
  await title.fill('本地草稿')
  const update = await author(
    room + '/' + m.id,
    { version: m.version, body: '确认集合地点\n周三前交给接待组。', refs },
    200,
    'PATCH',
  )
  const reload = button(form, '载入新内容')
  await reload.waitFor()
  assert.equal(await title.inputValue(), '本地草稿')
  assert.ok(await confirm.isDisabled())
  await reload.click()
  assert.equal(await title.inputValue(), '确认集合地点')
  assert.equal(await description.inputValue(), update.body)
  const accepted = { title: '核对南门路线', description: '周二发给接待组。' }
  await title.fill(accepted.title)
  await description.fill(accepted.description)
  await convert(b, m.id)
  assert.equal(submissions.length, 0)
  await confirm.click()
  const detail = a.locator('.detail')
  await detail.getByText(accepted.title, { exact: true }).waitFor()
  await detail.getByText(accepted.description, { exact: true }).waitFor()
  const existing = button(dialog(b), '查看已有任务')
  await existing.waitFor()
  await existing.click()
  await b.locator('.detail').getByText(accepted.title, { exact: true }).waitFor()
  await button(b.locator('.inspector'), '关闭面板').click()
  await b.locator('.detail').waitFor({ state: 'hidden' })
  assert.equal(submissions.length, 1)
  assert.deepEqual(submissions[0].discussion, { id: m.id, version: update.version })
  const board = await owner(root + '/board')
  assert.equal(board.tasks.length, 2)
  const created = board.tasks.find((t) => t.origin?.discussion === m.id)
  await urls.refresh()
  const bookmark = urls.href('/' + project + '/board?task=' + created.id)
  const openSource = button(detail, '查看原消息')
  const material = detail.locator('.discussion-reference')
  await openSource.waitFor()
  await detail.locator('.task-attachment').waitFor()
  assert.equal(await material.count(), 2)
  await checkLayout(a, true)
  await checkLayout(a, false)
  console.log(
    'PASS explicit confirmation, live edit review, second member opens the same task, compact layout',
  )

  await owner(root + '/resources/' + doc.id, { name: '路线定稿' }, 200, 'PATCH')
  await owner(root + '/tasks/' + task.id, { version: 1, title: '确认参会名单' }, 200, 'PATCH')
  await material.filter({ hasText: '路线定稿' }).waitFor()
  await material.filter({ hasText: '确认参会名单' }).waitFor()
  await upload('second', { mode: 'update', target: file.id, base: file.version })
  await detail.locator('.task-attachment').filter({ hasText: 'v2' }).waitFor()
  await button(detail, '来源 v1').click()
  const preview = a.getByRole('dialog', { name: '文件预览' })
  await preview.getByText('此类型不支持在线预览').waitFor()
  const [download] = await Promise.all([
    a.waitForEvent('download'),
    button(preview, '下载此版本').click(),
  ])
  assert.equal(download.suggestedFilename(), filename)
  assert.equal(await readFile(await download.path(), 'utf8'), 'first')
  await button(preview, '关闭预览').click()
  await material.filter({ hasText: '路线定稿' }).click()
  await urls.wait(a, '/' + project + '/doc/' + doc.id)
  await a.locator('article .cm-content').first().waitFor()
  await a.goBack()
  await material.filter({ hasText: '确认参会名单' }).click()
  await detail.locator('h2').filter({ hasText: '确认参会名单' }).waitFor()
  await a.goto(bookmark)
  await openSource.click()
  await urls.wait(a, path + '?message=' + m.id)
  const linked = button(row(a, m.id), '查看关联任务 #' + created.num)
  await linked.click()
  await openSource.waitFor()
  await owner(root + '/tasks/' + task.id, { version: 2 }, 200, 'DELETE')
  const unavailable = material.filter({ hasText: '任务不可用' })
  await unavailable.waitFor()
  assert.ok(await unavailable.isDisabled())
  await withdraw(update)
  await openSource.click()
  await row(a, m.id)
    .getByText(/撤回了一条消息/)
    .waitFor()
  await a.goto(bookmark)
  await detail.getByText(accepted.description, { exact: true }).waitFor()
  console.log(
    'PASS live reference names, source file version and original download name, return links and withdrawal',
  )

  const fileOnly = await post('', [refs[1]])
  await convert(b, fileOnly.id)
  const pending = dialog(b)
  assert.equal(await pending.getByLabel('任务名称').inputValue(), '整理项目资料')
  await withdraw(fileOnly)
  await pending.getByText(/消息已撤回/).waitFor()
  assert.ok(await button(pending, '确认创建').isDisabled())
  assert.ok(!(await pending.innerText()).includes(filename))
  await button(pending, '取消').click()
  const revoked = await post('仅成员可见的临时讨论', [refs[0]])
  await convert(b, revoked.id)
  const route = root + '/members/' + revoked.author.id
  const plan = await owner(route + '/handoff')
  await owner(route + '/remove', {
    version: plan.target.version,
    projectVersion: plan.projectVersion,
    tasks: [],
  })
  await pending.waitFor({ state: 'hidden' })
  await b.locator('.home').waitFor()
  assert.ok(!(await b.locator('body').innerText()).includes(revoked.body))
  assert.equal(submissions.length, 1)
  assert.deepEqual(errors, [])
  console.log('PASS reference-only message, withdrawal during review and removal during review')
} finally {
  await browser?.close()
  await f.cleanup()
  await rm(process.env.ORBIT_UPLOADS, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 })
}
