import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { fixture } from './fixture.mjs'
import { linkMap } from './urls.mjs'
import { openDocument } from './open-document.mjs'

process.env.PI_MODE = 'off'
const f = await fixture()
let browser
try {
  browser = await chromium.launch({ channel: process.env.ORBIT_BROWSER || 'chrome' })
  const page = await browser.newPage({
    locale: 'zh-CN',
    viewport: { width: 1400, height: 892 },
    reducedMotion: 'no-preference',
    deviceScaleFactor: 1.5,
  })
  page.setDefaultTimeout(8000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const headers = { 'x-orbit': '1', origin: f.address }
  const post = async (path, data) => {
    const response = await page.request.post(f.address + '/api' + path, { headers, data })
    assert.ok(response.ok())
    return response.json()
  }
  await post('/auth/register', { name: 'project_motion', password: randomUUID() })
  const { id } = await post('/projects', { name: '协作与交互检查' })
  await post('/projects/' + id + '/tasks', { title: '讨论笔记', description: '', key: randomUUID() })
  await post('/projects/' + id + '/files/folders', { name: '资料', key: randomUUID() })
  const urls = await linkMap(f)
  await page.goto(urls.href('/' + id + '/board'))
  const button = (name, scope = page) => scope.getByRole('button', { name, exact: true })
  const active = async (target) => assert.ok(await target.evaluate((e) => document.activeElement === e))
  const escape = () => page.keyboard.press('Escape')
  const popup = page.locator('[data-orbit-popup]:popover-open')
  const account = button('账号菜单')
  const toggle = page.locator('.masthead button[aria-expanded]')
  const settled = async (node) =>
    node.evaluate(async (el) => {
      await new Promise(requestAnimationFrame)
      await Promise.allSettled(el.getAnimations().map((a) => a.finished))
    })
  // Playwright's click normally waits for stable geometry. Exercise keyboard
  // activation while a dialog or drawer is still moving underneath a popup.
  const activateEarly = (trigger) =>
    trigger.evaluate((el) => {
      el.focus({ preventScroll: true })
      el.click()
    })
  const assertPanel = async (trigger, side, panel = popup) => {
    await panel.waitFor()
    await settled(panel)
    // Read all three values in the same frame. A moving trigger can otherwise
    // advance between separate Playwright geometry queries.
    const button = await trigger.elementHandle()
    const { anchor, card, origin } = await panel.evaluate(
      (el, button) => ({
        anchor: button.getBoundingClientRect().toJSON(),
        card: el.getBoundingClientRect().toJSON(),
        origin: getComputedStyle(el).transformOrigin.split(' ').map(parseFloat),
      }),
      button,
    )
    await button.dispose()
    assert.ok(card.x >= 0 && card.y >= 0)
    assert.ok(card.x + card.width <= page.viewportSize().width + 1)
    assert.ok(card.y + card.height <= page.viewportSize().height + 1)
    assert.ok(
      Math.abs(origin[0] + card.x - (anchor.x + anchor.width / 2)) < 1.5,
      JSON.stringify({ viewport: page.viewportSize(), anchor, card, origin }),
    )
    if (side === 'above') {
      assert.ok(Math.abs(card.y + card.height + 6 - anchor.y) < 1.5)
      assert.ok(Math.abs(origin[1] - card.height) < 1)
    } else {
      assert.ok(Math.abs(card.y - (anchor.y + anchor.height + 6)) < 1.5)
      assert.equal(origin[1], 0)
    }
  }
  await page.locator('.board').waitFor()
  await page.evaluate(() => document.fonts.ready)
  await account.click()
  await assertPanel(account, 'above')
  const menu = await popup.boundingBox()
  const row = await account.boundingBox()
  assert.ok(Math.abs(menu.width - row.width) < 1.5 && Math.abs(menu.x - row.x) < 1.5)
  await page.keyboard.press('ArrowDown')
  await active(button('个人空间', popup))
  await escape()
  await active(account)
  await account.click()
  await button('账号安全', popup).click()
  const security = page.getByRole('dialog', { name: '账号安全' })
  await security.waitFor()
  await escape()
  await security.waitFor({ state: 'detached' })
  await active(account)
  const switcher = page.locator('.project-select .picker')
  await switcher.click()
  await assertPanel(switcher, 'below')
  await escape()
  await active(switcher)

  // Change direction while the navigation is in motion. The retiring
  // menu must stop intercepting Tab and pointer activity immediately.
  await account.click()
  await toggle.evaluate(async (el) => {
    for (let i = 0; i < 5; i++) {
      el.click()
      await new Promise(requestAnimationFrame)
    }
  })
  assert.equal(await popup.count(), 0)
  assert.equal(await page.locator('.sidebar.nav-leave-active:not([inert])').count(), 0)
  await page.locator('.sidebar').waitFor({ state: 'detached' })
  const workspace = page.locator('.workspace')
  const rail = page.locator('.rail')
  await settled(page.locator('.nav-gap'))
  assert.equal((await workspace.boundingBox()).x, (await rail.boundingBox()).width)
  await toggle.click()
  await settled(page.locator('.nav-gap'))
  assert.equal((await workspace.boundingBox()).x, (await page.locator('.sidebar').boundingBox()).width)

  // Only move the selection when navigation commits. Changing sections
  // should not remount the settings sidebar or take focus from the trigger.
  await button('项目设置').click()
  await page.locator('.setup-side nav').waitFor()
  const section = button('成员与邀请')
  await section.focus()
  await section.press('Enter')
  await page.locator('.setup-section.section-members').waitFor()
  await active(section)
  assert.equal(await section.getAttribute('aria-current'), 'page')
  const markerCounts = await button('基本信息').evaluate(async (general) => {
    const nav = general.closest('nav')
    const members = nav.querySelector('[aria-current="page"]')
    const counts = []
    for (const target of [general, members, general, members, general]) {
      target.click()
      await new Promise(requestAnimationFrame)
      counts.push(nav.getAnimations({ subtree: true }).filter((a) => a.id === 'orbit-current').length)
    }
    return counts
  })
  assert.ok(
    markerCounts.every((n) => n <= 1),
    'Only one settings indicator can move at once',
  )
  await page.locator('.setup-section.section-general').waitFor()
  await button('任务看板').click()
  await page.locator('.board').waitFor()

  // A nested popup is also in the top layer. Closing it must leave the
  // parent menu interactive and return focus one level at a time.
  const view = button('视图选项')
  await view.click()
  const sort = page.getByRole('combobox', { name: '任务排序' })
  await activateEarly(sort)
  await settled(page.locator('.display-settings'))
  await assertPanel(sort, 'below', page.locator('.choice-panel:popover-open'))
  await escape()
  await active(sort)
  assert.equal(await popup.count(), 1)
  await escape()
  await active(view)

  const create = button('新建任务')
  await create.click()
  const dialog = page.getByRole('dialog', { name: '新建任务' })
  const owner = dialog.getByRole('combobox', { name: '负责人', exact: true })
  await activateEarly(owner)
  await settled(dialog)
  await assertPanel(owner, 'below')
  await escape()
  await active(owner)
  assert.equal(await popup.count(), 0)
  assert.ok(await dialog.isVisible())
  await escape()
  await active(create)
  await dialog.waitFor({ state: 'detached' })

  // As the workspace widens, the grid can gain a column while the action
  // itself keeps the same dimensions. The popup still has to follow it.
  await button('共享文件').click()
  const folder = button('更多操作 · 资料')
  await folder.waitFor()
  await button('网格视图').click()
  await toggle.click()
  await activateEarly(folder)
  await settled(page.locator('.nav-gap'))
  await assertPanel(folder, 'below')
  await escape()
  await active(folder)
  await toggle.click()
  await settled(page.locator('.nav-gap'))

  // A desktop editor must get one final width, not a frame-by-frame resize
  // that repeatedly reflows the text or changes its cursor and selection.
  await openDocument(page)
  await page.getByText('已保存', { exact: true }).first().waitFor()
  const widths = await toggle.evaluate(async (button) => {
    const editor = document.querySelector('.workspace')
    const widths = new Set()
    button.click()
    for (let i = 0; i < 12; i++) {
      await new Promise(requestAnimationFrame)
      widths.add(editor.clientWidth)
    }
    return [...widths]
  })
  assert.equal(widths.length, 1)
  await toggle.click()
  await account.waitFor()
  await button('任务看板').click()

  const display = button('显示设置')
  const repeatedPress = () =>
    display.evaluate(async (trigger) => {
      trigger.focus({ preventScroll: true })
      for (let i = 0; i < 3; i++) {
        await new Promise(requestAnimationFrame)
        trigger.click()
      }
      return trigger
        .querySelector(':scope > svg')
        .getAnimations()
        .filter((a) => a.id === 'orbit-press').length
    })
  assert.equal(await repeatedPress(), 1)
  await assertPanel(display, 'below')
  const motion = page.getByRole('switch', { name: '减少动态效果' })
  await motion.click()
  await escape()
  const noMotion = async () => {
    await account.click()
    await popup.waitFor()
    assert.equal(await popup.evaluate((e) => getComputedStyle(e).animationName), 'none')
    await escape()
    await toggle.click()
    await rail.waitFor()
    assert.equal(
      await page.locator('.nav-gap').evaluate((e) => getComputedStyle(e).transitionDuration),
      '0s',
    )
    assert.equal(
      await page.evaluate(
        () => document.getAnimations().filter((a) => a.id.startsWith('orbit-')).length,
      ),
      0,
    )
    await toggle.click()
    await account.waitFor()
  }
  await noMotion()
  assert.equal(await repeatedPress(), 0)
  await motion.click()
  await escape()
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await noMotion()
  await page.emulateMedia({ reducedMotion: 'no-preference', colorScheme: 'dark' })
  for (const width of [1024, 390, 320]) {
    await page.setViewportSize({ width, height: 735 })
    await page.locator('.sidebar').waitFor({ state: 'detached' })
    const trigger = button('展开侧栏')
    await trigger.click()
    const drawer = page.locator('.sidebar.drawer')
    await drawer.waitFor()
    await activateEarly(account)
    // Vue installs the transition after the initial frame. At that point
    // getAnimations() may still be empty even though the drawer is entering.
    await page.locator('.sidebar.drawer:not(.nav-enter-active)').waitFor()
    await assertPanel(account, 'above')
    await escape()
    await active(account)
    await escape()
    await drawer.waitFor({ state: 'detached' })
    await active(trigger)
  }
  assert.deepEqual(errors, [])
  console.log(
    'PASS anchored menus, interrupted navigation, keyboard return, nested dialogs, editor width and reduced motion',
  )
} finally {
  await browser?.close()
  await f.cleanup()
}
