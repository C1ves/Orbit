import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { linkMap } from './urls.mjs'
import { readDoc } from './read-doc.mjs'
import { checkMenu } from './surfaces.mjs'
import { select } from './select.mjs'
export async function writing({ a, b, click, shot, f, admin }) {
  const p = (await f.db.query('select id from projects order by id limit 1')).rows[0].id
  const headers = { origin: f.address, 'x-orbit': '1' }
  const root = f.address + '/api/projects/' + p + '/resources'
  const original =
    '# 现场执行手册\n\n## 来宾接待\n\n南门签到，志愿者发放地图。\n\n- [ ] 检查备用雨伞\n- [ ] 确认接驳车时间\n\n> 志愿者在东门集合。\n\n## 发布日程\n\n09:00 开放入场\n\n10:00 院系交流\n\n12:00 午餐'
  const doc = await (
    await a.request.post(root, {
      headers,
      data: { kind: 'doc', name: '来宾接待案', content: original, key: randomUUID() },
    })
  ).json()
  const path = root + '/' + doc.id + '/versions'
  const saved = (page) => page.locator('.sync.success').filter({ hasText: '已保存' }).waitFor()
  const body = (page) => page.locator('article .cm-content')
  const see = (page, value) => body(page).getByText(value).first().waitFor({ timeout: 15000 })
  async function more(page, action) {
    await click(page, '更多')
    await click(page, action)
  }
  async function end(page) {
    await body(page).focus()
    await page.keyboard.press('Control+End')
  }
  async function append(page, value) {
    await end(page)
    await page.keyboard.insertText(value)
  }
  async function exportFile(page) {
    const download = page.waitForEvent('download')
    await more(page, '导出 Markdown')
    return readFile(await (await download).path(), 'utf8')
  }
  const documentPath = '/' + p + '/doc/' + doc.id
  const urls = await linkMap(f)
  for (const page of [a, b]) {
    await page.goto(page === a ? urls.href(documentPath) : f.address + '/#' + documentPath)
    await page.locator('.md-h1').filter({ hasText: '现场执行手册' }).waitFor()
    await urls.wait(page, documentPath)
  }
  assert.equal(await exportFile(a), original)
  assert.equal(await a.locator('.selection-menu').count(), 0)
  for (const [page, peer, line] of [
    [a, b, '请出示预约码。'],
    [b, a, '周舟负责核对名单。'],
  ]) {
    await page.locator('.cm-line').filter({ hasText: '南门签到' }).click()
    await page.keyboard.press('End')
    await page.keyboard.insertText(line)
    await see(peer, line)
  }
  await body(a).focus()
  await a.keyboard.press('Control+z')
  await a.waitForFunction(
    () => !document.querySelector('.cm-content').textContent.includes('请出示预约码'),
  )
  assert.match(await readDoc(a), /周舟负责核对名单/)
  await a.keyboard.press('Control+Shift+z')
  await see(b, '请出示预约码')
  await b.keyboard.press('Shift+Home')
  await a.locator('.cm-ySelectionCaret').first().waitFor({ state: 'attached' })
  await click(a, '定位到 周舟')
  await a.waitForTimeout(160)
  await shot(a, 'writing-peers')
  await end(a)
  await a.keyboard.press('Shift+Home')
  for (const width of [1440, 390, 320]) {
    await a.setViewportSize({ width, height: width === 1440 ? 900 : 800 })
    await checkMenu(a.locator('.selection-menu'), true)
    await shot(a, 'selection-' + width)
  }
  await a.setViewportSize({ width: 1440, height: 900 })
  await b.locator('.cm-ySelectionCaret').first().waitFor({ state: 'attached' })
  await click(a, '评论')
  await a.locator('dialog textarea').fill('午餐地点确定了吗？')
  await click(a, '发表评论')
  await a.locator('.note-message').first().waitFor()
  await click(a, '关闭窗口')
  await b.locator('.md-note').first().click()
  await b.locator('dialog textarea').fill('在第一食堂二楼。')
  await click(b, '发送回复')
  await b.locator('.note-message').nth(1).waitFor()
  await shot(b, 'writing-comment')
  await click(b, '定位原文')
  await b.waitForFunction(() => window.getSelection().toString().includes('午餐'))
  await more(a, '文档评论')
  await a.locator('.note-row').first().click()
  await click(a, '解决评论')
  await a.getByText('重新打开').waitFor()
  await click(a, '关闭窗口')
  await a.locator('.md-check').first().click()
  await b.locator('.md-check:checked').waitFor()
  await append(a, '\n\n')
  await a.keyboard.type('# ')
  await a.keyboard.insertText('安全检查')
  await a.locator('.md-h1').filter({ hasText: '安全检查' }).waitFor()
  await append(a, '\n\n- **应急联系人**')
  await b.locator('.md-StrongEmphasis').first().waitFor()
  await append(a, '\n- [ ] 检查入口')
  await a.keyboard.press('Enter')
  await a.keyboard.press('Enter')
  await a.keyboard.type('/')
  await a.locator('.block-menu').waitFor()
  await checkMenu(a.locator('.block-menu'))
  await shot(a, 'writing-blocks')
  // Enter on an IME candidate must not insert or execute the selected block.
  await body(a).dispatchEvent('keydown', {
    key: 'Enter',
    code: 'Enter',
    keyCode: 229,
    isComposing: true,
    bubbles: true,
    cancelable: true,
  })
  await a.locator('.block-menu').waitFor()
  await a.keyboard.insertText('表格')
  await a.keyboard.press('Enter')
  await a.locator('.md-cell').first().waitFor()
  await a.keyboard.insertText('地点')
  await b.locator('.md-cell').filter({ hasText: '地点' }).waitFor()
  await append(a, '\n\n~~~js\nlet count = 2\n~~~\n\n脚注 [^原始] <extra keep="true"/>')
  await a.keyboard.press('Shift+Home')
  await more(a, 'Markdown 源码')
  assert.match(await readDoc(a), /\*\*应急联系人\*\*/)
  await click(a, '返回正文')
  await a.waitForFunction(() => window.getSelection().toString().includes('脚注'))
  const exported = await exportFile(a)
  assert.match(exported, /\| 地点 \| 说明 \|/)
  assert.match(exported, /脚注 \[\^原始\] <extra keep="true"\/>/)
  await end(a)
  await more(a, '引用任务')
  await a.locator('.pick-list button').filter({ hasText: '修复移动端导航' }).click()
  await b.locator('article .reference.done').waitFor()
  await saved(a)
  await shot(a, 'writing-live')
  await a.setViewportSize({ width: 390, height: 800 })
  await shot(a, 'writing-mobile')
  await a.setViewportSize({ width: 1440, height: 900 })
  await more(a, '版本历史')
  await click(a, '命名当前版本')
  await a.getByLabel('版本名称').fill('志愿者确认稿')
  await click(a, '保存版本')
  await a.locator('.timeline').getByText('志愿者确认稿').waitFor()
  await click(a, '关闭历史')
  console.log('PASS rich Markdown, two cursors, local undo/redo, comments, task reference and export')

  const entries = await (await a.request.get(path)).json()
  assert.ok(
    entries.find((e) => e.authors.length === 2),
    'tracks both active editors',
  )
  const target = entries.find((e) => e.title === '志愿者确认稿')
  const version = path + '/' + target.id
  assert.equal((await admin.request.get(path)).status(), 404)
  assert.equal((await admin.request.get(version)).status(), 404)
  assert.equal((await admin.request.post(version + '/restore', { headers, data: {} })).status(), 404)
  await b.locator('.cm-line').filter({ hasText: '南门签到' }).click()
  await b.keyboard.press('Home')
  await b.keyboard.press('Shift+ArrowRight')
  await b.keyboard.press('Shift+ArrowRight')
  await b.keyboard.insertText('西门')
  await append(b, '\n\n新增现场指引')
  await see(a, '新增现场指引')
  await more(a, '版本历史')
  await a.locator('.timeline').getByText('志愿者确认稿').click()
  await a.locator('.diff-row ins').first().waitFor()
  const stale = await (await a.request.get(version)).json()
  await append(b, '\n同事刚补充的联系电话')
  await a.locator('.change-alert').waitFor()
  assert.equal(await a.getByRole('button', { name: '恢复此版本' }).isDisabled(), true)
  const expired = await a.request.post(version + '/restore', {
    headers,
    data: { key: randomUUID(), base: stale.base, target: stale.target },
  })
  assert.equal(expired.status(), 409)
  await click(a, '重新比较')
  await a
    .locator('.diff-lines')
    .getByText(/联系电话/)
    .first()
    .waitFor()
  await a.locator('.diff-row del').first().waitFor()
  await a.mouse.move(2, 2)
  await shot(a, 'writing-diff')
  await a.emulateMedia({ colorScheme: 'dark' })
  await shot(a, 'writing-diff-dark')
  await a.emulateMedia({ colorScheme: 'light' })
  await a.locator('.versions .folded').first().click()
  await a.locator('.passage table').first().waitFor()
  await a.locator('.versions .folded[aria-expanded="true"]').first().click()
  await a.locator('.passage table').first().waitFor({ state: 'detached' })
  await a.locator('.versions .folded').first().click()
  await click(a, '切换为单栏')
  assert.equal(await a.locator('.diff-row:not(.modified) .newer:visible').count(), 0)
  await shot(a, 'writing-unified')
  await click(a, '切换为并排')
  await click(a, '对比 Markdown 源码')
  await a.locator('.sourceCode [data-line]').first().waitFor()
  await shot(a, 'writing-source')
  await click(a, '对比 Markdown 源码')
  await click(a, '旧稿全文')
  await a.bringToFront()
  const titleBox = await a.locator('.version-scroll .preview h1').first().boundingBox()
  await a.mouse.dblclick(titleBox.x + 18, titleBox.y + titleBox.height / 2)
  await a.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  const fragment = await a.evaluate(() => getSelection().toString())
  assert.ok(fragment.length > 0)
  await click(a, '复制选区')
  await a.getByText('已复制选区').waitFor()
  assert.equal(await a.evaluate(() => navigator.clipboard.readText()), fragment)
  await click(a, '对比当前')
  await a.setViewportSize({ width: 320, height: 800 })
  await a.waitForTimeout(180)
  await a.getByText('已复制选区').waitFor({ state: 'hidden' })
  await checkMenu(a.locator('.compare-tools'))
  await a.mouse.move(2, 2)
  await shot(a, 'writing-diff-mobile')
  await click(a, '下一处差异')
  await a.locator('.compare-tools').getByText('2 / 2').waitFor()
  await click(a, '上一处差异')
  await click(a, '返回版本列表')
  await a.locator('.timeline').getByText('志愿者确认稿').click()
  await a.setViewportSize({ width: 1440, height: 900 })
  await saved(b)
  await f.db.query('ALTER TABLE resources ADD CONSTRAINT fail_recovery CHECK(revision < 0) NOT VALID')
  const restore = async () => {
    await click(a, '恢复此版本')
    await click(a, '确认恢复')
  }
  await restore()
  await a.locator('.past .error').waitFor()
  assert.match(await readDoc(b), /联系电话/)
  await f.db.query('ALTER TABLE resources DROP CONSTRAINT fail_recovery')
  const sent = a.waitForRequest((r) => r.url().endsWith('/restore'))
  await restore()
  await a.locator('.versions').waitFor({ state: 'detached' })
  const req = await sent
  assert.equal((await a.request.post(req.url(), { headers, data: req.postDataJSON() })).status(), 200)
  await b.waitForFunction(() => !document.querySelector('.cm-content').textContent.includes('联系电话'))
  assert.equal((await (await b.request.get(path)).json()).filter((e) => e.kind === 'restore').length, 1)
  await b.locator('.reference.done').waitFor()
  await shot(b, 'writing-restored')
  await more(a, '版本历史')
  await a.locator('.timeline').getByText('恢复前').first().click()
  await restore()
  await see(b, '联系电话')
  await saved(a)
  // Reconnection must survive online firing before the previous close event.
  for (let i = 0; i < 3; i++) {
    await b.context().setOffline(true)
    await b.locator('.sync.error').waitFor()
    await b.context().setOffline(false)
    await saved(b)
  }
  await b.context().setOffline(true)
  await b.locator('.sync.error').waitFor()
  await append(b, '\n离线保留的分组名单')
  await more(a, '版本历史')
  await a.locator('.timeline').getByText('志愿者确认稿').click()
  await restore()
  await a.locator('.versions').waitFor({ state: 'detached' })
  await b.context().setOffline(false)
  await see(a, '离线保留的分组名单')
  await saved(a)
  await saved(b)
  assert.equal(await exportFile(b), await exportFile(a))
  await a.reload()
  await a.locator('.reference.done').waitFor()
  await more(a, '版本历史')
  await a.locator('.timeline').getByText('志愿者确认稿').waitFor()
  await click(a, '关闭历史')
  console.log(
    'PASS named history, permissions, conflict, restore rollback, idempotent retry, offline merge',
  )
  for (const page of [a, b]) {
    await select(page, '切换资源', '项目说明')
    await page.locator('article .cm-content').waitFor()
    await click(page, '任务看板')
  }
  return doc.id
}
