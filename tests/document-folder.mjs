import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import * as Y from 'yjs'
import { click, button, projectFlow } from './pi-workspace.mjs'
import { openDocument } from './open-document.mjs'
import { pendingEdit } from './pi-session.mjs'

const names = [
  '开放日接待方案',
  '场地与路线',
  '志愿者排班表',
  '现场物料',
  '讨论记录 · 12 月',
  '雨天应急预案与各入口人员分组交接安排',
]
const body =
  '# 开放日接待方案\n\n周六上午九点，志愿者在图书馆前集合。签到台设在北门，带队同学提前半小时到场。\n\n## 当天安排\n\n- 09:00　校门签到，领取参观手册\n- 09:30　校园导览，途经图书馆和艺术中心\n- 10:30　分组参观，开放实验室\n\n## 接待分工\n\n林夏负责签到台，周舟对接各场馆。遇到降雨时，参观路线改走室内连廊。'
const tree = (p) => p.getByRole('group', { name: '文档目录' })
const item = (p, name) => tree(p).getByRole('button', { name, exact: true })
const editor = (p) => p.locator('article .cm-content').first()
const ready = async (p, text) => {
  await editor(p).getByText(text, { exact: false }).first().waitFor()
  await p.locator('.sync.success').waitFor()
}
const shot = async (p, name) => {
  await p.evaluate(() => document.fonts.ready)
  await p.screenshot({ path: 'test-results/document-folder/' + name + '.png', animations: 'disabled' })
  assert.ok(
    await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    'no viewport overflow',
  )
}
async function prepare(f, post) {
  const list = []
  for (const [i, name] of names.entries()) {
    const result = await post('/resources', { kind: 'doc', name, key: randomUUID() })
    list.push(result.id)
    const doc = new Y.Doc()
    doc.getText('source').insert(0, i ? '# ' + name + '\n\n本周安排' : body)
    await f.db.query('UPDATE resources SET snapshot=$1 WHERE id=$2', [
      Buffer.from(Y.encodeStateAsUpdate(doc)),
      result.id,
    ])
    doc.destroy()
  }
  return list
}
await projectFlow(async ({ a, joinProject, f, post, project, link, urls }) => {
  const docs = await prepare(f, post)
  const path = link('doc/' + docs[0])
  await a.setViewportSize({ width: 1440, height: 900 })
  await a.goto(path)
  await ready(a, names[0])
  try {
    await shot(a, 'expanded')
    const folder = button(a, '协作文档')
    assert.equal(await folder.getAttribute('aria-expanded'), 'true')
    assert.equal(await item(a, names[0]).getAttribute('aria-current'), 'page')
    assert.equal(await tree(a).locator('.doc-link').count(), 7)
    await item(a, names[5]).hover()
    await a.getByRole('tooltip').filter({ hasText: names[5] }).waitFor()
    await item(a, names[0]).hover()
    await a.getByRole('tooltip').waitFor({ state: 'hidden' })
    assert.equal(await item(a, names[0]).getAttribute('title'), null)
    const initial = await editor(a).boundingBox()
    const url = a.url()
    await editor(a).focus()
    await a.keyboard.press('Control+End')
    await a.keyboard.press('Shift+ArrowLeft')
    const selection = await a.evaluate(() => getSelection().toString())
    assert.ok(selection.length)
    await folder.click()
    await tree(a).waitFor({ state: 'hidden' })
    assert.equal(a.url(), url)
    assert.equal(await a.evaluate(() => getSelection().toString()), selection)
    assert.deepEqual(await editor(a).boundingBox(), initial)
    await shot(a, 'selection-retained')
    await a.reload()
    await ready(a, names[0])
    assert.equal(await folder.getAttribute('aria-expanded'), 'false')
    await a.mouse.move(1200, 790)
    await shot(a, 'collapsed')
    await folder.press('ArrowRight')
    await tree(a).waitFor()
    await folder.press('ArrowRight')
    assert.ok(await item(a, names[0]).evaluate((el) => el === document.activeElement))
    await a.keyboard.press('ArrowDown')
    await a.keyboard.press('Enter')
    await ready(a, names[1])
    await urls.wait(a, '/' + project + '/doc/' + docs[1])
    await a.goBack()
    await ready(a, names[0])
    await urls.wait(a, '/' + project + '/doc/' + docs[0])
    await click(a, 'Pi 助手')
    await a.getByLabel('发消息').fill('保留这一条草稿')
    await item(a, names[2]).click()
    await ready(a, names[2])
    assert.equal(await a.getByLabel('发消息').inputValue(), '保留这一条草稿')
    await a.emulateMedia({ colorScheme: 'dark' })
    await a.setViewportSize({ width: 1280, height: 900 })
    await shot(a, 'paired-dark')
    await click(a, '关闭面板')
    await a.emulateMedia({ colorScheme: 'light' })
    await editor(a).focus()
    await a.keyboard.press('Control+End')
    await a.keyboard.insertText('，周五确认')
    await item(a, names[3]).click()
    await ready(a, names[3])
    assert.equal(await a.getByRole('dialog').count(), 0)
    await item(a, names[2]).click()
    await ready(a, '周五确认')
    await editor(a).focus()
    await a.keyboard.press('Control+End')
    await a.keyboard.insertText('，保留本次改动')
    await item(a, names[4]).click()
    await item(a, names[1]).click()
    await ready(a, names[1])
    assert.equal(await item(a, names[1]).getAttribute('aria-current'), 'page')
    await item(a, names[2]).click()
    await ready(a, '保留本次改动')
    await pendingEdit(f, docs[2], async () => {
      await editor(a).focus()
      await a.keyboard.press('Control+End')
      await a.keyboard.insertText('，先留在排班表')
      await item(a, names[0]).click()
      await item(a, names[2]).click()
    })
    await ready(a, '先留在排班表')
    assert.equal(await item(a, names[2]).getAttribute('aria-current'), 'page')
    assert.equal(await a.getByRole('dialog').count(), 0)
    console.log(
      'PASS expansion, no editor jump, selection, keyboard, Back, Pi draft and immediate saved switch',
    )
    await a.context().setOffline(true)
    await a.locator('.sync.error').waitFor()
    await editor(a).focus()
    await a.keyboard.press('Control+End')
    await a.keyboard.insertText('，携带标牌')
    const previous = a.url()
    await item(a, names[0]).click()
    await a.getByRole('dialog', { name: '离开当前页面？' }).waitFor()
    await click(a, '取消')
    assert.equal(a.url(), previous)
    assert.match(await editor(a).innerText(), /携带标牌/)
    await a.context().setOffline(false)
    await a.locator('.sync.success').waitFor({ timeout: 15000 })
    await folder.hover()
    await click(a, '在目录中新建文档')
    await a.getByLabel('名称', { exact: true }).fill('物料核对表')
    await click(a, '保存')
    await item(a, '物料核对表').waitFor()
    await a.waitForFunction(() =>
      document.querySelector('.doc-link[aria-current]')?.textContent.includes('物料核对表'),
    )
    await editor(a).waitFor()
    await a.locator('.sync.success').waitFor()
    const peer = await joinProject()
    await peer.goto(path)
    await ready(peer, names[0])
    await item(peer, '物料核对表').waitFor()
    await urls.refresh()
    const { rows } = await f.db.query('SELECT id FROM resources WHERE project=$1 AND name=$2', [
      project,
      '物料核对表',
    ])
    assert.equal(rows.length, 1)
    const renamedPath = '/' + project + '/doc/' + rows[0].id
    await urls.wait(a, renamedPath)
    const original = a.url()
    await click(a, '更多')
    await click(a, '重命名')
    await a.getByLabel('名称', { exact: true }).fill('物料核对表 · 二稿')
    await click(a, '保存')
    await item(a, '物料核对表 · 二稿').waitFor()
    await item(peer, '物料核对表 · 二稿').waitFor()
    assert.equal(a.url(), original)
    await urls.refresh()
    assert.equal(urls.href(renamedPath), original)
    await peer.close()
    await item(a, names[0]).click()
    await ready(a, names[0])
    for (const width of [1024, 390, 320]) {
      await a.setViewportSize({ width, height: width === 320 ? 670 : 840 })
      await a.emulateMedia({ colorScheme: width === 390 ? 'dark' : 'light' })
      if (width < 760) await click(a, '展开侧栏')
      await folder.waitFor()
      if ((await folder.getAttribute('aria-expanded')) !== 'true') await folder.click()
      await tree(a).waitFor()
      await shot(a, 'folder-' + width)
      assert.ok(
        await tree(a).evaluate(
          (el) => el.getBoundingClientRect().right <= innerWidth && el.scrollWidth <= el.clientWidth + 1,
        ),
      )
      if (width === 1024) {
        await a.keyboard.press('Escape')
        await tree(a).waitFor({ state: 'hidden' })
        await folder.click()
      }
      await item(a, width === 390 ? names[1] : names[0]).click()
      await ready(a, width === 390 ? names[1] : names[0])
      if (width < 760) await a.locator('.sidebar').waitFor({ state: 'hidden' })
    }
    await a.setViewportSize({ width: 1440, height: 900 })
    for (let i = 1; i <= 20; i++)
      await post('/resources', { kind: 'doc', name: '分组安排 ' + i, key: randomUUID() })
    await item(a, '分组安排 20').waitFor()
    await openDocument(a, '分组安排 20')
    await a.waitForFunction(() =>
      document.querySelector('.doc-link[aria-current]')?.textContent.includes('分组安排 20'),
    )
    await a.reload()
    await a.locator('.sync.success').waitFor()
    await a.waitForFunction(() => document.querySelector('.folder-list')?.scrollTop > 0)
    await a.locator('.folder-list').evaluate((el) => {
      const row = el.querySelector('[aria-current]').getBoundingClientRect()
      if (
        row.top < el.getBoundingClientRect().top - 1 ||
        row.bottom > el.getBoundingClientRect().bottom + 1
      )
        throw Error('active row outside scroll area')
    })
    await shot(a, 'long-list')
    console.log(
      'PASS offline guard, shared create/rename, compact rail, 390/320 drawer and long list active row',
    )
  } catch (e) {
    await shot(a, 'failure')
    throw e
  }
})
