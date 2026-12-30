import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { fixture } from './fixture.mjs'
import { linkMap } from './urls.mjs'
import { login } from './pi-session.mjs'
import { client, file } from './agent-client.mjs'
import { plan, noteFile } from './files-samples.mjs'

process.env.PI_FORCE_OFF = '1'
process.env.NODE_ENV = 'test'
const dir = await mkdtemp(join(tmpdir(), 'orbit-browser-agent-'))
process.env.ORBIT_UPLOADS = dir
const f = await fixture()
const errors = []
let browser
const register = (name) =>
  login(
    f,
    { name: name === '林晨' ? 'lin_chen' : 'xu_ning', nickname: name, password: randomUUID() },
    'register',
  )
const button = (tab, name) => tab.getByRole('button', { name, exact: true }).first()
const click = (tab, name) => button(tab, name).click()
try {
  const owner = await register('林晨'),
    member = await register('许宁')
  const p = (await owner('/projects', { name: '开放日筹备' })).id
  const P = '/projects/' + p
  await member('/projects/join', await owner(P + '/invites', {}))
  const connect = async (user, name, preset) => {
    const { token } = await user(P + '/agents', {
      name,
      preset,
      days: 1,
      extras: ['documents:read', 'files:read', 'files:revise'],
    })
    const call = client(f, token)
    await call.init()
    return call
  }
  const coordinator = await connect(owner, '协调助手', 'coordinate')
  const worker = await connect(member, '开发助手', 'work')
  const source = await coordinator('/files', file(plan()))
  const urls = await linkMap(f)
  browser = await chromium.launch({ channel: process.env.ORBIT_BROWSER || 'chrome' })
  const [a, b] = await Promise.all(
    [owner, member].map(async (user, index) => {
      const tab = await browser.newPage({
        locale: 'zh-CN',
        viewport: index ? { width: 320, height: 730 } : { width: 1440, height: 900 },
        colorScheme: index ? 'dark' : 'light',
      })
      tab.setDefaultTimeout(10000)
      tab.on('pageerror', (e) => errors.push(e.message))
      tab.on('response', (r) => {
        if (r.status() >= 500) errors.push(r.status())
      })
      await tab
        .context()
        .addCookies([{ url: f.address, name: 'orbit', value: user.cookie.split('=')[1] }])
      const ready = tab.waitForResponse((r) => r.url().endsWith(P + '/files') && r.ok())
      const path = '/' + p + '/board'
      await tab.goto(index ? f.address + '/#' + path : urls.href(path))
      await ready
      await tab.locator('.board').waitFor()
      await urls.wait(tab, path)
      return tab
    }),
  )
  const uid = (await coordinator('/members?q=' + encodeURIComponent('许宁'))).items[0].id
  const task = await coordinator('/tasks', {
    title: '核对签到页',
    assignee: uid,
    acceptance: '打印表格并确认手册领取',
    sources: [{ file: source.id, versionId: source.versionId, page: 2 }],
  })
  const path = '/tasks/' + task.id
  for (const tab of [a, b]) {
    await tab.locator('.card').filter({ hasText: '核对签到页' }).first().click()
    await button(tab, '来源 v1 · 第 2 页').waitFor()
  }
  await click(a, '来源 v1 · 第 2 页')
  await a.getByLabel('PDF 第 2 页', { exact: true }).waitFor()
  await click(a, '关闭预览')
  await b.getByPlaceholder('写下评论…').fill('保留这条私人草稿')
  const started = await worker(path + '/actions', { action: 'start', version: task.version })
  await worker(path + '/comments', { body: '已核对第 2 页。' })
  await a.locator('.comment').filter({ hasText: '许宁 · 开发助手' }).waitFor()
  const proof = await worker('/documents', {
    name: '核对记录',
    content: '# 交付清单\n\n版本独立核验成功',
  })
  const edition = '/' + p + '/doc/' + proof.id + '?version=' + proof.versionId
  await urls.refresh()
  assert.equal(proof.versionLink, urls.href(edition))
  const form = await worker('/files', file(noteFile('签到表.md', '第一版')))
  const submit = async (version, artifact) =>
    worker(path + '/actions', {
      version,
      action: 'submit',
      reason: '实测签到流程',
      documents: [{ document: proof.id, versionId: proof.versionId }],
      files: [{ file: form.id, versionId: artifact.versionId }],
    })
  await submit(started.version, form)
  for (const tab of [a, b]) {
    await tab.locator('.acceptance').getByText('交付 · 许宁 · 开发助手').waitFor()
    await tab.locator('.acceptance .edition-links button').first().click()
    await urls.wait(tab, edition)
    await tab.locator('.versions .preview').getByText('版本独立核验成功').waitFor()
    await tab.goBack()
    await tab.locator('.acceptance .edition-links button').first().waitFor()
    await urls.wait(tab, '/' + p + '/board?task=' + task.id)
  }
  await click(a, '退回修改')
  await a.getByLabel('退回原因', { exact: true }).fill('补一列领取确认')
  await click(a, '退回任务')
  await b.locator('.rejection').filter({ hasText: '补一列领取确认' }).waitFor()
  assert.equal(await b.getByPlaceholder('写下评论…').inputValue(), '保留这条私人草稿')
  const context = await worker(path + '/context')
  const next = await worker(
    '/files/' + form.id + '/versions?base=' + form.versionId,
    file(noteFile('签到表.md', '第 2 版，已补充领取确认')),
  )
  await submit(context.task.version, next)
  await worker(
    '/files/' + form.id + '/versions?base=' + next.versionId,
    file(noteFile('签到表.md', '第 3 版，下一场活动')),
  )
  await button(a, '提交版 v2').waitFor()
  await click(a, '验收通过')
  await button(b, '验收版 v2').waitFor()
  await click(b, '验收版 v2')
  await b.getByText('第 2 版，已补充领取确认', { exact: false }).first().waitFor()
  await click(b, '关闭预览')
  await a.locator('.history summary').click()
  await a.locator('.history .event').filter({ hasText: '林晨 · 协调助手' }).waitFor()
  assert.equal((await worker(path + '/context')).task.state, 'done')
  assert.deepEqual(errors, [])
  console.log(
    'PASS two live browsers, new task and PDF source by SSE, exact document version, return, private draft, approval of v2 after v3',
  )
} finally {
  await browser?.close()
  await f.cleanup()
  await rm(dir, { recursive: true, force: true })
}
