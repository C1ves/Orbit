import { openLogin } from './open-login.mjs'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { fixture } from './fixture.mjs'
import { homeAccount } from './home-actions.mjs'
import { configure, intercept } from './upstream.mjs'
import { click, button } from './pi-workspace.mjs'
import { openDocument } from './open-document.mjs'
import { drawSample } from './ink-sample.mjs'
import { noteFile, plan } from './files-samples.mjs'

// Chrome grants localhost extra privileges. Keep the server on loopback but
// let Chrome load a real non-secure IP origin, including WS, SSE and uploads.
const host = '192.0.2.88'
const uploads = await mkdtemp(join(tmpdir(), 'orbit-http-'))
process.env.ORBIT_UPLOADS = uploads
const upstream = intercept()
const errors = []
let f, browser
try {
  f = await fixture()
  const origin = 'http://' + host + ':' + new URL(f.address).port
  f.origins.push(origin)
  browser = await chromium.launch({
    channel: process.env.ORBIT_BROWSER || 'chrome',
    args: ['--no-proxy-server', '--host-resolver-rules=MAP ' + host + ' 127.0.0.1'],
  })
  async function account(username, nickname) {
    const page = await browser.newPage({ locale: 'zh-CN', reducedMotion: 'reduce' })
    page.setDefaultTimeout(10000)
    page.on('pageerror', (error) => errors.push(error.message))
    const response = await openLogin(page, origin)
    assert.equal((await response.serverAddr()).ipAddress, '127.0.0.1')
    assert.equal(await page.evaluate(() => isSecureContext), false)
    assert.deepEqual(errors, [])
    await page.getByRole('note').filter({ hasText: 'HTTP' }).waitFor()
    const password = randomUUID()
    async function signIn(register) {
      if (register) {
        await click(page, '注册账号')
        await page.getByLabel('昵称', { exact: true }).fill(nickname)
      }
      await page.getByLabel('用户名', { exact: true }).fill(username)
      await page.getByLabel('密码', { exact: true }).fill(password)
      await click(page, register ? '创建账号' : '登录')
      await page.locator('.home').waitFor()
    }
    await signIn(true)
    await homeAccount(page, '退出登录')
    await signIn(false)
    const cookie = (await page.context().cookies(origin)).find((c) => c.name === 'orbit')
    assert.ok(cookie?.httpOnly && !cookie.secure && cookie.sameSite === 'Lax')
    return page
  }
  const [a, b] = await Promise.all([account('tang_ning', '唐宁'), account('xu_chen', '许晨')])
  await click(a, '创建项目')
  await a.getByLabel('项目名称', { exact: true }).fill('校园开放日')
  const created = a.waitForResponse(
    (r) => r.url() === origin + '/api/projects' && r.request().method() === 'POST',
  )
  await click(a, '创建')
  const { id } = await (await created).json()
  await a.locator('.board').waitFor()
  const model = await configure(f.db, id)
  await f.db.query(
    `UPDATE ai_models SET capabilities=capabilities || '{"vision":true}'::jsonb WHERE id=$1`,
    [model],
  )
  await a.reload()
  await a.getByRole('button', { name: /查看项目成员/ }).click()
  await click(a, '生成邀请码')
  await click(b, '加入项目')
  await b.getByLabel('邀请码', { exact: true }).fill(await a.locator('.invite code').innerText())
  await click(b, '加入')
  await b.locator('.board').waitFor()
  await a.locator('.person').getByText('许晨').waitFor()

  const both = (fn) => Promise.all([a, b].map(fn))
  await both(async (page) => {
    await Promise.all([
      page.waitForEvent('websocket', (ws) => ws.url() === origin.replace('http:', 'ws:') + '/collab'),
      openDocument(page),
    ])
    await page.locator('.sync.success').waitFor()
  })
  await a.locator('article .cm-content').focus()
  await a.keyboard.insertText('确认集合时间')
  await b.locator('article .cm-content').getByText('确认集合时间').waitFor()
  await both((page) => click(page, '共享文件'))
  await b.getByText('还没有共享文件').waitFor()
  const chooser = a.waitForEvent('filechooser')
  await click(a, '上传文件')
  const pdf = plan()
  await (await chooser).setFiles([noteFile('集合.md', '# 东门签到'), pdf])
  await click(b, '预览 · 集合.md')
  await b.locator('.file-reading h1').getByText('东门签到').waitFor()
  await click(b, '关闭预览')
  await click(b, '预览 · ' + pdf.name)
  await b.getByLabel('PDF 第 1 页', { exact: true }).waitFor()
  const [download] = await Promise.all([b.waitForEvent('download'), click(b, '下载此版本')])
  assert.ok(pdf.buffer.equals(await readFile(await download.path())))
  await click(b, '关闭预览')
  console.log('PASS non-secure HTTP login, cookies, WS editing, SSE upload, preview and download')

  // The second account receives the strokes live. Inserting the transcript
  // checks the browser fingerprint against the API's SHA-256 without WebCrypto.
  await both(async (page) => {
    await click(page, '在线白板')
    await page.locator('.surface[data-ready=true]').waitFor()
  })
  await drawSample(a)
  await click(b, 'Pi 助手')
  await b.locator('.suggest').getByText('识别笔迹').click()
  await b.getByText('手写笔迹 · 28 笔', { exact: true }).waitFor()
  upstream.respond(() => ({ text: '明天 14:30 开会' }))
  await click(b, '发送')
  await click(b, '确认并发送')
  await click(b, '放入白板')
  assert.equal(await b.getByLabel('转录文字').inputValue(), '明天 14:30 开会')
  await click(b, '添加文字')
  await button(b, '定位文字').waitFor()
  console.log('PASS non-secure HTTP shared whiteboard and Pi transcription with synthetic upstream')

  await click(a, '项目设置')
  await click(a, 'Agent 接入')
  const [guide, endpoint] = await a.evaluate(async () => {
    const guide = await (await fetch('/AGENT.md')).text()
    const contract = await (await fetch('/openapi.json')).json()
    return [guide, contract.servers[0].url]
  })
  assert.ok(guide.includes(origin))
  assert.equal(endpoint, origin + '/api/v1')
  // Exercise the HTTP clipboard fallback without touching the system clipboard.
  await a.evaluate(() => {
    document.execCommand = (command) => {
      if (command !== 'copy') return false
      const clipboardData = new DataTransfer()
      document.dispatchEvent(new ClipboardEvent('copy', { clipboardData, cancelable: true }))
      const text = clipboardData.getData('text/plain')
      window.guideCopied = text.includes(location.origin + '/AGENT.md') && !text.includes('orb_')
      return true
    }
  })
  await a.getByText('接入指南', { exact: true }).click()
  await click(a, '复制接入提示词')
  assert.ok(await a.evaluate(() => window.guideCopied))
  await click(a, '创建授权')
  await a.getByRole('dialog').getByRole('note').filter({ hasText: 'HTTP' }).waitFor()
  await a.getByLabel('Agent 名称').fill('校对助手')
  const [issued] = await Promise.all([
    a.waitForResponse((r) => r.url().endsWith('/agents') && r.request().method() === 'POST'),
    click(a, '生成令牌'),
  ])
  assert.equal(issued.status(), 200)
  const identity = await a.locator('.agent-token').evaluate(async (receipt) => {
    const response = await fetch('/api/v1/me', {
      headers: { authorization: 'Bearer ' + receipt.textContent },
      credentials: 'omit',
      redirect: 'error',
    })
    return response.json()
  })
  assert.equal(identity.project?.api, endpoint + '/projects/' + id)
  await click(a, '我已保存')
  assert.deepEqual(errors, [])
  console.log('PASS non-secure HTTP personal Agent grant and exact service address')
} finally {
  upstream.reset()
  await browser?.close()
  await f?.cleanup()
  await rm(uploads, { recursive: true, force: true })
}
