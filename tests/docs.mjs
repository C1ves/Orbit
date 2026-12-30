import { openDocument } from './open-document.mjs'
import { readDoc } from './read-doc.mjs'
import assert from 'node:assert/strict'
export async function docs({ a, b, click, shot }) {
  for (const p of [a, b]) await openDocument(p)
  const field = (p) => p.locator('.cm-content')
  await field(a).waitFor()
  const more = a.getByRole('button', { name: '更多', exact: true })
  await more.press('ArrowUp')
  await a.keyboard.press('Home')
  assert.equal(await a.evaluate(() => document.activeElement.getAttribute('aria-label')), '重命名')
  await a.keyboard.press('Escape')
  assert.ok(await more.evaluate((el) => el === document.activeElement))
  await field(a).click()
  assert.equal(await field(a).evaluate((el) => getComputedStyle(el).outlineStyle), 'none')
  assert.equal(
    await a.locator('article .cm-editor').evaluate((el) => getComputedStyle(el).outlineStyle),
    'none',
  )
  await a.keyboard.press('Shift+Tab')
  await a.keyboard.press('Tab')
  assert.equal(await field(a).evaluate((el) => document.activeElement === el), true)
  // CodeMirror applies its focus class after the browser moves focus.
  const focused = a.locator('article.keyboard-entry .cm-editor.cm-focused')
  await focused.waitFor()
  assert.notEqual(await focused.evaluate((el) => getComputedStyle(el).boxShadow), 'none')
  await a.keyboard.insertText('# 校园开放日网站\n\n## 验收标准\n\n375 px 下可访问全部导航项\n')
  await b.locator('article .md-h1').waitFor()
  await field(b).focus()
  await b.keyboard.press('Control+End')
  await click(b, '更多')
  await click(b, '引用任务')
  // Drop the first HTTP response after the server commits. A retry must reuse the same Y.Text anchor.
  await b.route(
    '**/tasks/*/links',
    async (route) => {
      await route.fetch()
      await route.fulfill({ status: 503, json: { message: '模拟响应中断' } })
    },
    { times: 1 },
  )
  await b.locator('.pick-list button').first().click()
  await b.locator('dialog').waitFor({ state: 'detached' })
  assert.equal((await field(b).innerText()).split('修复移动端导航').length - 1, 1)
  await a.locator('article .reference.done').waitFor()
  await Promise.all(
    [a, b].map(async (p, i) => {
      await field(p).focus()
      await p.keyboard.press('Control+Home')
      await p.keyboard.insertText(i ? '乙\n' : '甲\n')
    }),
  )
  for (const p of [a, b]) {
    await p.locator('article').getByText(/甲/).first().waitFor()
    await p.locator('article').getByText(/乙/).first().waitFor()
    await p.locator('article .reference.done').waitFor()
    await p.getByText('已保存', { exact: true }).waitFor()
  }
  assert.equal(await readDoc(a), await readDoc(b))
  await shot(a, 'document')
  // A remote edit between insertion and undo must survive.
  await field(a).focus()
  await a.keyboard.press('Control+End')
  await click(a, '更多')
  await click(a, '引用任务')
  await a.locator('.pick-list button').first().press('Enter')
  await b.locator('article .reference').nth(1).waitFor()
  await field(b).focus()
  await b.keyboard.press('Control+Home')
  await b.keyboard.insertText('并发补充\n')
  await a
    .locator('article')
    .getByText(/并发补充/)
    .first()
    .waitFor()
  await a.locator('.reference-undo button').click()
  await b.locator('article .reference').nth(1).waitFor({ state: 'detached' })
  await b.waitForFunction(
    () => document.querySelector('article').innerText.split('修复移动端导航').length === 2,
  )
  assert.match(await field(b).innerText(), /并发补充/)
  await a.getByText('已保存', { exact: true }).waitFor()
  await field(a).focus()
  await a.keyboard.press('Control+a')
  const selection = () => a.evaluate(() => window.getSelection()?.toString())
  const text = await selection()
  assert.ok(text.includes('验收标准'))
  assert.equal(await a.getByRole('button', { name: /Pi 助手|整理选区|Pi 对话/ }).count(), 0)
  assert.equal(await selection(), text)
  assert.equal(await field(a).evaluate((el) => document.activeElement === el), true)
  for (const width of [739, 740, 741]) {
    await a.setViewportSize({ width, height: 860 })
    await a.waitForFunction((w) => document.querySelector('.document').clientWidth === w, width)
    await a.locator('article').waitFor({ state: 'visible' })
    assert.equal(await selection(), text)
  }
  await a.setViewportSize({ width: 1440, height: 900 })
  await a.keyboard.press('Control+End')
  await b.locator('article .reference').first().click()
  await b.locator('.detail').getByText('修复移动端导航').waitFor()
  await b.locator('.detail .text').first().click()
  await field(b).focus()
  await b.keyboard.press('Control+End')
  await b.keyboard.insertText('\n- [ ] 确认首页文案')
  await b.keyboard.press('Shift+Home')
  await click(b, '转为任务')
  await click(b, '关联已有任务')
  await b.locator('.pick-list button').first().click()
  await a.locator('article .reference.done').nth(1).waitFor()
  await b.locator('.toast button').click()
  await a.locator('article .reference.done').nth(1).waitFor({ state: 'detached' })
  await field(b).focus()
  await b.keyboard.press('Control+End')
  await b.keyboard.press('Shift+Home')
  await click(b, '转为任务')
  await click(b, '创建任务')
  await a.locator('article .reference.todo').waitFor()
  await click(b, '解除关联')
  await click(b, '确认解除')
  await a.locator('article .reference.todo').waitFor({ state: 'detached' })
  await click(b, '关闭面板')
  assert.match(await readDoc(a), /确认首页文案/)
  console.log('PASS shared Markdown, concurrent edits, live task references, unlink')
}
