import { openLogin } from './open-login.mjs'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { chromium } from 'playwright'
import { fixture } from './fixture.mjs'
import { configure, intercept } from './upstream.mjs'
import { linkMap } from './urls.mjs'

export const button = (page, name) => page.getByRole('button', { name, exact: true }).first()
export const click = (page, name) => button(page, name).click()
export const shot = (page, name) =>
  page.screenshot({ path: 'test-results/review/' + name + '.png', animations: 'disabled' })

// Independent browser contexts, real network, temporary PostgreSQL. The only stub is the provider.
export async function projectFlow(run, { seedModel = true } = {}) {
  const upstream = intercept()
  const f = await fixture()
  let browser, peer
  const errors = []
  try {
    browser = await chromium.launch({ channel: process.env.ORBIT_BROWSER || 'chrome' })
    const password = randomUUID()
    async function signIn(page, create, name) {
      if (create) await click(page, '注册账号')
      await page.getByLabel('用户名', { exact: true }).fill(
        {
          唐宁: 'tang_ning',
          许晨: 'xu_chen',
          温晴: 'wen_qing',
          张静: 'zhang_jing',
          罗青: 'luo_qing',
          李诗: 'li_shi',
        }[name] ?? name,
      )
      if (create) await page.getByLabel('昵称', { exact: true }).fill(name)
      await page.locator('input[type=password]').fill(password)
      await click(page, create ? '创建账号' : '登录')
      await page.locator('.home,.shell').first().waitFor()
    }
    async function account(create = false, name = '唐宁', options = {}) {
      const page = await (peer ?? browser).newPage({
        locale: 'zh-CN',
        viewport: { width: 1280, height: 900 },
        colorScheme: 'light',
        reducedMotion: 'reduce',
        ...options,
      })
      page.setDefaultTimeout(8000)
      page.on('console', (m) => {
        if (m.type() === 'error' && !m.text().startsWith('Failed to load resource:'))
          errors.push(m.text().slice(0, 200))
      })
      page.on('pageerror', (e) => {
        errors.push(e.message)
        console.error(e.message)
      })
      await openLogin(page, f.address)
      await signIn(page, create, name)
      return page
    }
    const a = await account(true)
    if (process.env.ORBIT_PEER_BROWSER) {
      peer = await chromium.launch({ channel: process.env.ORBIT_PEER_BROWSER })
      console.log('Primary and peer browser versions', browser.version(), peer.version())
    }
    await click(a, '创建项目')
    await a.getByLabel('项目名称', { exact: true }).fill('春季校园游园会')
    const created = a.waitForResponse(
      (r) => r.url() === f.address + '/api/projects' && r.request().method() === 'POST',
    )
    await click(a, '创建')
    const { id: project } = await (await created).json()
    const urls = await linkMap(f)
    const link = (path) => urls.href('/' + project + '/' + path)
    await urls.wait(a, '/' + project + '/board')
    await a.locator('.board').waitFor()
    const model = seedModel ? await configure(f.db, project) : undefined
    if (seedModel) {
      // Database fixtures bypass management's catalog-changed SSE event.
      await a.reload()
      await button(a, 'Pi 助手').waitFor()
    }
    const base = '/api/projects/' + project
    async function post(path, data) {
      const res = await a.request.post(f.address + base + path, {
        headers: { origin: f.address, 'x-orbit': '1' },
        data,
      })
      assert.equal(res.status(), 200, await res.text())
      if (path === '/resources') await urls.refresh()
      return res.json()
    }
    async function joinProject(name = '许晨') {
      const page = await account(true, name)
      const { code } = await post('/invites', {})
      await click(page, '加入项目')
      await page.getByLabel('邀请码', { exact: true }).fill(code)
      await click(page, '加入')
      await page.locator('.board').waitFor()
      await urls.wait(page, '/' + project + '/board')
      return page
    }
    async function send(page, question, respond) {
      upstream.respond(respond)
      const before = await page.locator('.answer').count()
      const box = page.getByLabel('发消息')
      await box.fill(question)
      // The final answer can render before the response stream closes.
      // Only submit the next turn once the composer is ready to send.
      await page.locator('.assistant .send-prompt[aria-label="发送"]:enabled').waitFor()
      await box.press('Enter')
      const reply = page.locator('.answer').nth(before)
      try {
        const confirm = button(page, '确认并发送')
        await reply.locator('.deliver').or(confirm).first().waitFor({ timeout: 15000 })
        if (await confirm.isVisible()) {
          await page.locator('dialog').filter({ hasText: 'protocol.orbit.test' }).waitFor()
          await confirm.click()
        }
        await reply.locator('.deliver').waitFor({ timeout: 15000 })
      } catch (e) {
        const details = await page
          .locator('.assistant .error')
          .allInnerTexts()
          .catch(() => [])
        console.error('Pi', question, details.join(' '))
        throw e
      }
      return reply
    }
    await run({
      a,
      f,
      browser,
      upstream,
      account,
      joinProject,
      signIn,
      model,
      project,
      link,
      urls,
      base,
      post,
      send,
    })
    assert.deepEqual(errors, [])
  } finally {
    upstream.reset()
    await peer?.close()
    await browser?.close()
    await f.cleanup()
  }
}
