import { openLogin } from './open-login.mjs'
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { fixture } from './fixture.mjs'
import { login } from './pi-session.mjs'
import { linkMap } from './urls.mjs'

const f = await fixture()
let browser, page
const errors = []
try {
  const name = '开放日 Web 设计'
  const password = randomUUID()
  const handle = 'link_owner'
  const api = await login(f, { name: handle, nickname: '陈悦', password }, 'register')
  const { id: p } = await api('/projects', { name })
  const P = '/projects/' + p
  const { id: r } = await api(P + '/resources', {
    kind: 'doc',
    key: randomUUID(),
    name: '接待手册 · 初稿',
    content: '# 入口安排\n\n南门签到，东门离场。',
  })
  const { id: t } = await api(P + '/tasks', { key: randomUUID(), title: '核对入口与手册' })
  const path = '/' + p + '/doc/' + r
  const urls = await linkMap(f)
  const address = (internal) => urls.href(internal).slice(f.address.length)
  const updated = address(path)
  const old = '/p/old-name-' + p.toString(36) + '/doc/old-draft-' + r.toString(36)
  const names = { project: '开放日 2027', resource: '接待手册 终稿', task: '核对入口与手册' }
  const task = address('/' + p + '/board?task=' + t)
  const board = address('/' + p + '/board')
  assert.match(updated, /^\/p\/[\w-]{8}\/doc\/[\w-]{8}$/)
  assert.match(task, /^\/p\/[\w-]{8}\/task\/[\w-]{8}$/)
  for (const target of [updated, old, task, '/login', '/admin', '/admin/users/1']) {
    const res = await fetch(f.address + target)
    assert.equal(res.status, 200, target)
    assert.match(res.headers.get('content-type'), /text\/html/)
    assert.equal(res.headers.get('referrer-policy'), 'same-origin')
    const html = await res.text()
    assert.ok(html.includes('id="app"') && !html.includes('南门签到'))
  }
  for (const target of [
    '/api/missing',
    '/assets/missing.js',
    '/p/a/unknown',
    '/p/a/doc/missing.css',
    '/admin/missing',
    '/api/v1/missing',
  ]) {
    const res = await fetch(f.address + target)
    assert.ok(res.status >= 400 && !/text\/html/.test(res.headers.get('content-type')), target)
  }
  browser = await chromium.launch({ channel: process.env.ORBIT_BROWSER || 'chrome' })
  page = await browser.newPage({
    locale: 'zh-CN',
    viewport: { width: 1280, height: 850 },
    reducedMotion: 'reduce',
  })
  page.setDefaultTimeout(7000)
  page.on('pageerror', (e) => errors.push(e.message))
  const at = (url) => page.waitForURL(f.address + url)
  const editor = page.locator('article .cm-content').first()
  const ready = async () => {
    await editor.filter({ hasText: '南门签到' }).waitFor()
    await page.locator('.sync.success').waitFor()
  }
  await openLogin(page, f.address + updated)
  await page.getByLabel('用户名', { exact: true }).fill(handle)
  await page.getByLabel('密码', { exact: true }).fill(password)
  await page.getByRole('button', { name: '登录', exact: true }).click()
  await ready()
  await at(updated)
  await editor.click()
  await page.keyboard.press('Control+End')
  await page.keyboard.press('Shift+ArrowLeft')
  const selection = () => page.evaluate(() => window.getSelection()?.toString())
  assert.equal(await selection(), '。')
  const history = await page.evaluate(() => window.history.length)
  const project = (await api(P + '/board')).project
  await api(
    P,
    { name: names.project, timezone: project.timezone, version: project.version },
    200,
    'PATCH',
  )
  await api(P + '/resources/' + r, { name: names.resource }, 200, 'PATCH')
  await page.getByText(names.resource, { exact: true }).first().waitFor()
  await at(updated)
  assert.equal(await page.evaluate(() => window.history.length), history)
  assert.equal(await selection(), '。')
  console.log(
    'PASS direct document sign-in, live project and document rename, preserved selection and history length',
  )
  await page.reload()
  await ready()
  await at(updated)
  await page.goto(f.address + old)
  await ready()
  await at(updated)
  await page.goto(f.address + '/#' + path)
  await ready()
  await at(updated)
  await page.goto(f.address + '/#/' + p + '/board')
  await at(board)
  await page.locator('.card').filter({ hasText: names.task }).click()
  await page.locator('.detail').waitFor()
  await at(task)
  await page.goBack()
  await at(board)
  await page.locator('.detail').waitFor({ state: 'hidden' })
  await page.goForward()
  await at(task)
  await page.locator('.detail').waitFor()
  await page.getByRole('button', { name: '关闭面板' }).first().click()
  await at(board)
  await page.goto(f.address + task)
  await page.reload()
  await page.locator('.task-title').filter({ hasText: names.task }).waitFor()
  await at(task)
  assert.equal(urls.path(page.url()), '/' + p + '/board?task=' + t)
  assert.deepEqual(errors, [])
  console.log(
    'PASS /p/ links, stale labels, legacy hash bookmarks, task Back/Forward, direct reload and protected HTTP routes',
  )
} catch (e) {
  console.error('Link regression at', page?.url().replace(f.address, '') || 'HTTP check')
  throw e
} finally {
  await browser?.close()
  await f.cleanup()
}
