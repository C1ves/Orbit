import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { login } from './pi-session.mjs'

process.env.PI_FORCE_OFF = '1'
const dir = await mkdtemp(join(tmpdir(), 'orbit-direct-history-'))
process.env.ORBIT_UPLOADS = dir
const { fixture } = await import('./fixture.mjs')
let f, browser
try {
  f = await fixture()
  const register = (name, nickname) => login(f, { name, nickname, password: randomUUID() }, 'register')
  const viewer = await register('anchor', '江帆')
  const self = (await viewer('/me')).user.id
  const friend = async (name, nickname) => {
    const member = await register(name, nickname)
    await viewer('/friends/requests', { name })
    const incoming = (await member('/friends')).incoming[0]
    await member('/friends/requests/' + incoming.id + '/accept', {})
    return { uid: (await member('/me')).user.id, member }
  }
  // Neither person has ever belonged to a project.
  const { uid, member } = await friend('shoreline', '江畔学习小组 · 文献整理与校对负责人')
  const other = await friend('cloudmap', '江澜')
  const direct = '/direct/' + uid,
    reverse = '/direct/' + self
  const reply = (body) => member(reverse, { body, key: randomUUID() })
  const record = async () => (await viewer('/direct')).items.find((row) => row.peer.id === uid)
  const previous = []
  for (let i = 0; i < 55; i++) previous.push(await reply('上周的讨论 ' + (i + 1)))
  const through = previous.at(-1).id
  await viewer(direct + '/read', { through })
  const long = await reply('第一条未读\n' + '核对图纸。'.repeat(710))
  const next = []
  for (let i = 1; i < 64; i++) next.push(await reply('今天的新消息 ' + i))
  await other.member(reverse, { key: randomUUID(), body: '另一段对话中的内容' })

  browser = await chromium.launch({ channel: process.env.ORBIT_BROWSER || 'chrome' })
  const page = await browser.newPage({
    locale: 'zh-CN',
    viewport: { width: 1240, height: 760 },
    reducedMotion: 'no-preference',
  })
  const errors = []
  page.on('pageerror', (err) => errors.push(err.message))
  page.setDefaultTimeout(10000)
  await page
    .context()
    .addCookies([{ url: f.address, name: 'orbit', value: viewer.cookie.split('=')[1] }])
  const panel = page.locator('.direct-view')
  const feed = panel.getByRole('region', { name: '私信记录' })
  const line = (id) => feed.locator('[data-direct-id="' + id + '"]')
  const button = (root, name) => root.getByRole('button', { name, exact: true })
  const field = panel.getByLabel('私信内容')
  const enabled = () => panel.locator('textarea:enabled:not([readonly])').waitFor()
  const display = () =>
    page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
  const read = async (id, move) => {
    const ack = page.waitForResponse((response) => {
      const req = response.request()
      return (
        req.url() === f.address + '/api' + direct + '/read' &&
        req.postDataJSON().through === id &&
        response.ok()
      )
    })
    await move()
    await ack
    assert.equal((await record()).readThrough, id)
  }
  const bottom = () => feed.evaluate((el) => (el.scrollTop = el.scrollHeight))
  const bounds = async () => {
    const failures = await panel.evaluate((el) =>
      [
        el,
        ...el.querySelectorAll(
          '.direct-split,.direct-directory,.dm-column,.direct-room,.dm-entry,.bubble,.dm-compose,.dm-editor,.direct-head,.direct-search,.direct-person,.direct-identity,.dm-profile,.dm-field',
        ),
      ]
        .filter((node) => node.clientWidth && node.scrollWidth > node.clientWidth + 2)
        .map((node) => node.className),
    )
    assert.deepEqual(failures, [])
  }
  const visit = f.address + '/?tab=direct&peer=' + uid
  await page.goto(visit)
  await enabled()
  await page.evaluate(() => document.fonts.ready)
  await page.waitForTimeout(370)
  assert.equal(await feed.locator('li').first().getAttribute('data-direct-id'), String(long.id))
  assert.equal(await feed.locator('li').count(), 50)
  assert.equal((await record()).readThrough, through, 'a partially visible message stays unread')
  await bounds()

  // Replying on an older page must not skip all unread text to reveal the send.
  const receipt = page.waitForResponse(
    (response) =>
      response.url() === f.address + '/api' + direct && response.request().method() === 'POST',
  )
  await field.fill('我先确认第一部分')
  await field.press('Enter')
  const acknowledgement = await (await receipt).json()
  await enabled()
  await page.waitForTimeout(300)
  assert.equal((await record()).readThrough, through)
  assert.equal(await line(long.id).isVisible(), true)

  // A profile above the visible thread must suppress read receipts.
  await panel.locator('.dm-profile').click()
  const profile = page.getByRole('dialog')
  await profile.waitFor()
  await line(long.id).evaluate((el) => {
    const box = el.closest('[role=region]')
    box.scrollTop += el.getBoundingClientRect().bottom - box.getBoundingClientRect().bottom + 6
  })
  await page.waitForTimeout(350)
  assert.equal((await record()).readThrough, through)
  await read(long.id, () => page.keyboard.press('Escape'))
  await profile.waitFor({ state: 'hidden' })

  // Appending and prepending pages should neither duplicate records nor move the viewport.
  await button(feed, '加载较新的消息').click()
  await line(next.at(-1).id).waitFor()
  await read(next.at(-1).id, bottom)
  await feed.evaluate((el) => (el.scrollTop = 0))
  await display()
  const offsetBefore = (await line(long.id).boundingBox()).y
  await button(feed, '加载更早的消息').click()
  await line(previous[10].id).waitFor()
  await display()
  const offsetAfter = (await line(long.id).boundingBox()).y
  assert.ok(Math.abs(offsetBefore - offsetAfter) < 4, 'prepend keeps the first visible message anchored')
  await button(feed, '加载更早的消息').click()
  await line(previous[0].id).waitFor()
  const ids = await feed
    .locator('[data-direct-id]')
    .evaluateAll((nodes) => nodes.map((n) => Number(n.dataset.directId)))
  assert.deepEqual(
    ids,
    [...previous, long, ...next, acknowledgement].map((row) => row.id),
  )
  const old = previous[3]
  const changed = await member(
    reverse + '/' + old.id,
    { version: old.version, body: '很早之前的私信也要更新' },
    200,
    'PATCH',
  )
  await line(old.id).getByText(changed.body, { exact: true }).waitFor()
  await member(reverse + '/' + old.id + '/withdraw', { version: changed.version })
  await line(old.id).getByText('对方撤回了一条消息').waitFor()
  assert.ok(!(await panel.textContent()).includes(changed.body))

  // The server commits the first send, but its response never reaches the browser.
  const attempts = []
  const endpoint = f.address + '/api' + direct
  await page.route(endpoint, async (route) => {
    if (route.request().method() === 'POST') {
      attempts.push(route.request().postDataJSON())
      if (attempts.length === 1) {
        const response = await route.fetch()
        assert.equal(response.status(), 200)
        return route.abort('failed')
      }
    }
    await route.continue()
  })
  await field.fill('确认输入法候选')
  await field.dispatchEvent('compositionstart')
  await field.dispatchEvent('keydown', { key: 'Enter', isComposing: true })
  await field.dispatchEvent('compositionend')
  await field.press('Shift+Enter')
  await field.pressSequentially('ok')
  assert.equal(await field.inputValue(), '确认输入法候选\nok')
  assert.equal(attempts.length, 0)
  await field.press('Enter')
  await button(panel, '重试').click()
  await enabled()
  assert.equal(attempts.length, 2)
  assert.deepEqual(attempts[0], attempts[1])
  const sent = (await viewer(direct)).items.filter((item) => item.body === attempts[0].body)
  assert.equal(sent.length, 1)
  const mine = line(sent[0].id)
  await mine.waitFor()
  await page.unroute(endpoint)

  // An edit in another window is not silently overwritten or used as a new draft.
  await field.fill('还没有发送的内容')
  await mine.hover()
  await button(mine, '编辑').click()
  await field.fill('正在修改')
  const concurrent = await viewer(
    direct + '/' + sent[0].id,
    { body: '另一个窗口已保存', version: sent[0].version },
    200,
    'PATCH',
  )
  await mine.getByText(concurrent.body, { exact: true }).waitFor()
  assert.equal(await button(panel, '保存修改').isDisabled(), true)
  await button(panel, '取消编辑').click()
  assert.equal(await field.inputValue(), '还没有发送的内容')
  await mine.hover()
  await button(mine, '撤回').click()
  await button(page, '确认撤回').click()
  await mine.getByText('你撤回了一条消息').waitFor()
  assert.equal(await field.inputValue(), '还没有发送的内容')

  // Navigation preserves the new-message draft per friend, never editor text.
  const choose = async (id) => {
    await panel.locator('[data-peer-id="' + id + '"]').click()
    await enabled()
  }
  await choose(other.uid)
  assert.equal(await field.inputValue(), '')
  await field.fill('另一位好友的草稿')
  await choose(uid)
  assert.equal(await field.inputValue(), '还没有发送的内容')
  await page.locator('[data-section="friends"]').click()
  await page.getByLabel('好友用户名', { exact: true }).waitFor()
  await panel.waitFor({ state: 'hidden' })
  await page.goBack()
  await enabled()
  assert.equal(await field.inputValue(), '还没有发送的内容')
  const prior = line(acknowledgement.id)
  await prior.hover()
  await button(prior, '编辑').click()
  await field.fill('不能被当成新消息')
  await choose(other.uid)
  assert.equal(await field.inputValue(), '另一位好友的草稿')
  await choose(uid)
  assert.equal(await field.inputValue(), '还没有发送的内容')
  assert.equal(await button(panel, '保存修改').count(), 0)

  // A narrow view returns focus to this conversation without revealing draft text.
  await page.setViewportSize({ width: 480, height: 740 })
  await button(panel, '返回私信列表').click()
  await page.waitForFunction((id) => document.activeElement?.dataset.peerId === String(id), uid)
  assert.equal(await panel.locator('.dm-compose').count(), 0)
  assert.ok(!(await panel.textContent()).includes('还没有发送的内容'))
  await page.keyboard.press('Enter')
  await enabled()
  assert.equal(await field.inputValue(), '还没有发送的内容')
  await field.fill('在窄窗口补充新内容')
  await page.setViewportSize({ width: 1240, height: 760 })
  await bounds()
  await button(panel, '隐藏消息预览').click()
  assert.ok(!(await panel.locator('.direct-directory').textContent()).includes('另一段对话中的内容'))
  await button(panel, '显示消息预览').click()
  await panel.locator('.direct-directory').getByText('另一段对话中的内容').waitFor()
  await page.locator('[data-section="projects"]').click()
  await panel.waitFor({ state: 'hidden' })
  await page.goBack()
  await enabled()
  assert.equal(await field.inputValue(), '在窄窗口补充新内容')
  await choose(other.uid)
  assert.equal(await field.inputValue(), '另一位好友的草稿')
  await choose(uid)
  assert.equal(await field.inputValue(), '在窄窗口补充新内容')

  // The contact list must discard all in-memory drafts after a sync failure.
  const directory = f.address + '/api/direct'
  await page.route(directory, (route) => route.fulfill({ status: 503, json: { message: '稍后重试' } }))
  await reply('触发服务复核')
  await button(panel, '重新连接').waitFor()
  await page.unroute(directory)
  await button(panel, '重新连接').click()
  await enabled()
  assert.equal(await field.inputValue(), '')

  // A narrow view returns to the originating contact and supports keyboard search.
  await page.setViewportSize({ width: 450, height: 690 })
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '125%'
    document.documentElement.dataset.theme = 'dark'
  })
  await bounds()
  await button(panel, '返回私信列表').click()
  const search = panel.getByLabel('搜索私信联系人')
  await search.fill('@cloudmap')
  await search.press('ArrowDown')
  await page.keyboard.press('Enter')
  await feed.getByText('另一段对话中的内容').waitFor()
  assert.equal(await field.inputValue(), '')
  await bounds()
  await field.fill('仅在本次会话内')
  await page.context().setOffline(true)
  await panel.getByText('连接网络后查看私信').waitFor()
  assert.equal(await panel.locator('[data-direct-id],textarea,[data-peer-id]').count(), 0)
  await page.context().setOffline(false)
  await enabled()
  assert.equal(await field.inputValue(), '')
  await field.fill('解除好友关系后清除')
  await other.member('/friends/' + self + '/remove', {})
  await panel.getByText('暂时无法与对方私信').waitFor()
  assert.equal(await panel.locator('[data-direct-id],textarea').count(), 0)
  assert.ok(!(await panel.textContent()).includes('另一段对话中的内容'))

  // Restoring a friendship restores authorized history, never the old local draft.
  await viewer('/friends/requests', { name: 'cloudmap' })
  const renewed = (await other.member('/friends')).incoming[0]
  await other.member('/friends/requests/' + renewed.id + '/accept', {})
  await enabled()
  await feed.getByText('另一段对话中的内容').waitFor()
  assert.equal(await field.inputValue(), '')
  await field.fill('刷新后清除')
  await page.reload()
  await enabled()
  assert.equal(await field.inputValue(), '')
  // The old workbench's direct link still opens a complete conversation.
  await page.goto(f.address + '/?peer=' + other.uid)
  await enabled()
  await feed.getByText('另一段对话中的内容').waitFor()
  assert.equal(await page.locator('[data-section="direct"][aria-current="page"]').count(), 1)
  assert.deepEqual(errors, [])
  console.log(
    'Direct history, read boundaries, IME, send replay, edit conflicts, drafts and privacy passed.',
  )
} finally {
  await browser?.close()
  await f?.cleanup()
  await rm(dir, { recursive: true, force: true, maxRetries: 5 })
}
