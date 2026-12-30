import assert from 'node:assert/strict'
import { projectFlow, click, shot } from './pi-workspace.mjs'
import { threadId } from './urls.mjs'

await projectFlow(async ({ a, f, account, signIn, project, link, send, urls }) => {
  await click(a, 'Pi 助手')
  const first = '# 首次会议草稿\n\n志愿者培训安排在周四下午。'
  await send(a, '生成首次会议草稿', ({ call }) =>
    call('draft_document', { title: '首次会议草稿', content: first, finish: true }),
  )
  const text = first + '\n\n场地改为第三会议室。'
  await a.getByLabel('Markdown 草稿').fill(text)
  await a.getByText('已同步', { exact: true }).waitFor()
  await click(a, '移除当前引用')
  const counts = []
  for (let i = 2; i <= 61; i++) {
    await send(a, '现场筹备第 ' + i + ' 轮', ({ messages }) => {
      counts.push(messages.length)
      return {
        text: '第 ' + i + ' 轮核对完成。\n\n会议手册与签到表已经更新，接下来核实各小组的物料数量。',
      }
    })
  }
  assert.ok(Math.max(...counts) < 40)
  const thread = threadId(a.url())
  const ids = async () =>
    (await f.db.query('SELECT id FROM chat_messages WHERE thread=$1 ORDER BY id', [thread])).rows.map(
      (r) => r.id,
    )
  const expected = await ids()
  assert.equal(expected.length, 122)
  console.log(
    'PASS 61 UI turns and 122 durable rows, largest upstream context:',
    Math.max(...counts),
    'messages',
  )
  const view = 'board?pi=1&thread=' + thread
  async function history(page, proof) {
    const feed = page.locator('.assistant .feed')
    const entries = feed.locator('section[data-message]')
    const draft = page.getByLabel('Markdown 草稿')
    await entries.nth(29).waitFor()
    await urls.wait(page, '/' + project + '/' + view)
    assert.equal(await entries.count(), 30)
    await page.waitForFunction(() => {
      const f = document.querySelector('.feed')
      return f && f.scrollTop > 100 && f.scrollTop + f.clientHeight >= f.scrollHeight - 2
    })
    if (proof) await shot(page, 'history-latest')
    for (const size of [60, 90, 120, 122]) {
      const previous = await entries.first().getAttribute('data-message')
      const prior = page.locator('[data-message="' + previous + '"]')
      const offset = await feed.evaluate((el) => {
        el.scrollTop = 0
        return el.querySelector('[data-message]').getBoundingClientRect().top
      })
      await entries.nth(size - 1).waitFor()
      await page.evaluate(
        () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
      )
      const moved = Math.abs((await prior.boundingBox()).y - offset)
      assert.ok(moved < 2, 'reading anchor moved by ' + moved + 'px')
      if (proof && size === 60) {
        await shot(page, 'history-page')
        await click(page, '展开对话')
        await page.locator('.assistant.full .feed').waitFor()
        await urls.wait(page, '/' + project + '/pi?thread=' + thread)
        await page.goBack()
        await page.locator('.inspector .feed').waitFor()
        await urls.wait(page, '/' + project + '/' + view)
        const y = (await prior.boundingBox()).y
        assert.ok(
          Math.abs(y - offset) < 2,
          'expanding the panel lost the reading anchor (' + y + ' vs ' + offset + ')',
        )
      }
    }
    assert.deepEqual(
      await entries.evaluateAll((list) => list.map((el) => Number(el.dataset.message))),
      expected,
    )
    assert.equal(await draft.inputValue(), text)
    await feed.evaluate((el) => (el.scrollTop = 0))
    if (proof) await shot(page, 'history-first')
  }
  await a.reload()
  await history(a, true)
  await click(a, '账号菜单')
  await click(a, '退出登录')
  await a.getByLabel('用户名', { exact: true }).waitFor()
  // Opening a bookmarked hash link while signed out must survive the login redirect.
  await a.goto(f.address + '/#/' + project + '/' + view)
  await signIn(a, false, '唐宁')
  await history(a, false)
  await a.close()
  await f.restart()
  assert.deepEqual(await ids(), expected)
  const b = await account()
  await b.goto(link(view))
  await history(b, false)
  await click(b, '历史')
  await shot(b, 'history-delete')
  await click(b, '删除对话')
  const confirm = b.getByRole('dialog', { name: '删除对话？' })
  await confirm.getByText(/未发布的草稿/).waitFor()
  assert.ok(
    await confirm.getByRole('button', { name: '取消' }).evaluate((el) => el === document.activeElement),
  )
  await shot(b, 'history-delete-confirm')
  await b.keyboard.press('Escape')
  assert.deepEqual(await ids(), expected)
  await click(b, '删除对话')
  await click(b, '确认删除')
  await b.locator('dialog .topic-row').waitFor({ state: 'detached' })
  assert.equal((await ids()).length, 0)
  assert.equal((await f.db.query('SELECT count(*)::int n FROM chat_outputs')).rows[0].n, 0)
  console.log(
    'PASS exact pages, preserved scroll, first draft on reload, login and API+Postgres restart, explicit delete',
  )
})
