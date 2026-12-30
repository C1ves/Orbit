import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { chromium } from 'playwright'
import { fixture } from './fixture.mjs'
import { hashPassword } from '../apps/api/src/password.ts'

const password = randomUUID()
process.env.ORBIT_ADMIN_PASSWORD_HASH = await hashPassword(password)
const f = await fixture()
let browser
const errors = []
try {
  browser = await chromium.launch({ channel: process.env.ORBIT_BROWSER || 'chrome' })
  const context = await browser.newContext({ locale: 'en-US', reducedMotion: 'reduce' })
  const page = await context.newPage()
  page.setDefaultTimeout(8000)
  page.on('pageerror', (e) => errors.push(e.message))
  const click = (name) => page.getByRole('button', { name, exact: true }).first().click()
  const lang = (value, tab = page) => tab.locator('html[lang="' + value + '"]').waitFor()
  const change = async (value) => {
    await page.locator('.display-options:visible > button').first().click()
    await page.locator('.display-pop select').selectOption(value)
    await page.keyboard.press('Escape')
  }
  const system = (value) =>
    page.evaluate((tag) => {
      Object.defineProperty(navigator, 'language', { value: tag, configurable: true })
      window.dispatchEvent(new Event('languagechange'))
    }, value)
  await page.goto(f.address + '/login')
  await page.getByRole('heading', { name: 'Sign in' }).waitFor()
  await lang('en')
  await page.locator('#username').fill('admin')
  await system('zh-TW')
  await lang('zh-CN')
  await change('en')
  await lang('en')
  await system('en-GB')
  await system('zh-CN')
  await lang('en')
  assert.equal(await page.locator('#username').inputValue(), 'admin')
  await page.reload()
  await page.getByRole('heading', { name: 'Sign in' }).waitFor()
  const other = await context.newPage()
  await other.goto(f.address + '/download')
  await other.waitForFunction(() => document.title === 'Download Orbit')
  await change('zh-CN')
  await other.waitForFunction(() => document.title === '下载 Orbit')
  await page.reload()
  await page.getByRole('heading', { name: '登录' }).waitFor()
  await change('system')
  await lang('en')
  await other.close()
  await page.locator('#username').fill('admin')
  await page.locator('#password').fill(password)
  await click('Sign in')
  await page.locator('.home').waitFor()
  await click('Create project')
  await page.getByLabel('Project name', { exact: true }).fill('测试项目')
  await click('Create')
  await page.locator('.board').waitFor()
  const id = new URL(page.url()).pathname.slice(1).replace(/\/board$/, '')
  await change('zh-CN')
  await page.locator('.board [aria-label="新建任务"]').first().waitFor()
  await change('en')
  await page.locator('.board [aria-label="New task"]').first().waitFor()
  assert.ok((await page.locator('body').innerText()).includes('测试项目'))
  const paths = [
    '',
    'device',
    'download',
    ...[
      'board',
      'doc',
      'canvas',
      'files',
      'discussion',
      'settings/general',
      'settings/members',
      'settings/agents',
      'settings/activity',
      'settings/lifecycle',
      'settings/pi',
      'pi',
    ].map((view) => id + '/' + view),
    'admin',
    'admin/users',
    'admin/projects',
    'admin/agents',
    'admin/settings',
    'admin/calls',
    'admin/audit',
  ]
  for (const route of paths) {
    await page.goto(f.address + '/' + route)
    await page.locator('.display-options:visible').first().waitFor()
    await lang('en')
    if (route.endsWith('/doc')) {
      const editor = page.locator('article .cm-content')
      await editor.waitFor()
      await change('zh-CN')
      assert.equal(await editor.getAttribute('aria-label'), '文档正文')
      await change('en')
      assert.equal(await editor.getAttribute('aria-label'), 'Document body')
    }
    await page.evaluate(() => document.fonts.ready)
    await page.waitForLoadState('load')
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    )
    const text = (await page.locator('body').innerText()).replaceAll('测试项目', '')
    const untranslated = text.split('\n').filter((line) => /\p{Script=Han}/u.test(line))
    if (untranslated.length) errors.push([route, untranslated])
    for (const width of [390, 1280]) {
      await page.setViewportSize({ width, height: 800 })
      await page.evaluate(
        () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
      )
      if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth))
        errors.push('overflow ' + width + ' ' + route)
    }
  }
  assert.deepEqual(errors, [])
  console.log(
    'PASS language selection, live system and tab changes, persistence, user content and English routes',
  )
} finally {
  await browser?.close()
  await f.cleanup()
}
