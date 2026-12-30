import assert from 'node:assert/strict'
import { projectFlow, click, shot } from './pi-workspace.mjs'
import { select } from './select.mjs'
import { threadId } from './urls.mjs'

await projectFlow(async ({ a, account, f, project, upstream, send, urls }) => {
  await click(a, 'Pi 助手')
  await select(a, '资料范围', '仅消息与附件')
  await click(a, '新对话')
  assert.equal(await a.getByLabel('资料范围', { exact: true }).innerText(), '仅消息与附件')
  // The mock holds its HTTP response until the user's abort reaches the transport.
  let started
  const running = new Promise((resolve) => {
    started = resolve
  })
  upstream.respond(async ({ signal }) => {
    started()
    if (!signal.aborted)
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, 10000)
        signal.addEventListener(
          'abort',
          () => {
            clearTimeout(timer)
            resolve()
          },
          { once: true },
        )
      })
    return { text: '应在收到此回答前取消' }
  })
  await a.getByLabel('发消息').fill('取消中的问题')
  await click(a, '发送')
  await click(a, '确认并发送')
  await a.locator('.answer').waitFor()
  await running
  await click(a, '停止')
  await a
    .locator('.answer .error')
    .getByText(/生成已取消/)
    .or(a.locator('.answer .error').filter({ hasText: /生成已取消/ }))
    .first()
    .waitFor()
  assert.equal(await a.locator('.answer').count(), 1)
  await click(a, '重试')
  assert.equal(await a.getByLabel('发消息').inputValue(), '取消中的问题')
  await send(a, '取消中的问题', () => ({ text: '重试后得到答复' }))
  const before = await a
    .locator('[data-message]')
    .evaluateAll((rows) => rows.map((r) => Number(r.dataset.message)))
  assert.equal(before.length, 4)
  assert.equal(new Set(before).size, 4)
  assert.ok(before.every((id) => id > 0))
  assert.equal((await f.db.query('SELECT count(*)::int n FROM chat_messages')).rows[0].n, 4)
  await shot(a, 'chat-interrupted')
  console.log(
    'PASS cancel during generation, retry without duplicate bubbles and explicit message-only scope',
  )

  await click(a, '新对话')
  await select(a, '资料范围', '任务、文档与白板')
  const first = '# 现场安排\n\n初始草稿'
  const local = '# 现场安排\n\n断网期间的修改，保留 28 份手册。'
  const remote = '# 现场安排\n\n同事已向服务台移交 16 份手册。'
  await send(a, '请生成一份现场安排', ({ call }) =>
    call('draft_document', { title: '现场安排', content: first, finish: true }),
  )
  const url = a.url()
  const thread = threadId(url)
  const value = (page) => page.getByLabel('Markdown 草稿')
  const b = await account()
  await b.goto(url)
  await value(b).waitFor()
  await a.context().setOffline(true)
  await value(a).fill(local)
  await click(a, '预览草稿')
  await a.locator('.draft-preview').filter({ hasText: '保留 28 份手册' }).waitFor()
  await a.getByText('重试同步').waitFor()
  await shot(a, 'draft-retry')
  await click(a, '继续编辑')
  assert.equal(await value(a).inputValue(), local)
  await value(b).fill(remote)
  await b.getByText('已同步', { exact: true }).waitFor()
  await a.context().setOffline(false)
  await a.reload()
  await click(a, '核对版本')
  const modal = a.getByRole('dialog', { name: '核对版本' })
  await modal.getByText(/断网期间的修改/).waitFor()
  await modal.getByText(/同事已向服务台/).waitFor()
  await a.setViewportSize({ width: 320, height: 720 })
  await shot(a, 'draft-compare-mobile')
  assert.ok(await modal.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
  await click(a, '放弃本地修改')
  assert.equal(await value(a).inputValue(), remote)
  await a.reload()
  assert.equal(await value(a).inputValue(), remote)
  assert.equal(await a.getByText('核对版本').count(), 0)
  console.log(
    'PASS offline edit, preview, pending storage through reload, explicit conflict resolution and mobile dialog',
  )

  await a.getByLabel('发消息').fill('请再复核一次')
  await click(a, '历史')
  const other = a.locator('dialog .topic-row:not(.current) .title').first()
  await a.route('**/threads/*?limit=*', (route) =>
    route.fulfill({ status: 503, json: { message: '读取暂时失败' } }),
  )
  await other.click()
  await a.getByText('读取暂时失败').waitFor()
  assert.equal(urls.path(a.url()), urls.path(url))
  assert.equal(threadId(a.url()), thread)
  assert.equal(await value(a).inputValue(), remote)
  assert.equal(await a.getByLabel('发消息').inputValue(), '请再复核一次')
  await a.unroute('**/threads/*?limit=*')

  // Miss a deletion event, as when a laptop sleeps with this conversation open.
  await a.route('**/events?**', (route) => route.abort())
  await a.reload()
  await value(a).waitFor()
  await a.getByLabel('发消息').fill('未发送的旧问题')
  await click(b, '历史')
  const current = b.locator('dialog .topic-row.current')
  await b.route('**/threads/*', (route) =>
    route.request().method() === 'DELETE'
      ? route.fulfill({ status: 503, json: { message: '删除未完成，请重试' } })
      : route.continue(),
  )
  await current.getByLabel('删除对话').click()
  await click(b, '确认删除')
  await b.getByRole('dialog').getByRole('alert').filter({ hasText: '删除未完成，请重试' }).waitFor()
  assert.equal(await current.count(), 1)
  await b.unroute('**/threads/*')
  await current.getByLabel('删除对话').click()
  await click(b, '确认删除')
  await current.waitFor({ state: 'detached' })
  assert.equal(await value(a).count(), 1)
  await click(a, '历史')
  await value(a).waitFor({ state: 'detached' })
  await a.keyboard.press('Escape')
  await urls.wait(a, '/' + project + '/board?pi=1')
  assert.equal(await a.getByLabel('发消息').inputValue(), '')
  assert.equal(await a.locator('[data-message]').count(), 0)
  assert.equal(
    await a.evaluate(() =>
      Object.values(sessionStorage).some((item) => item.includes('未发送的旧问题')),
    ),
    false,
  )
  console.log('PASS missed deletion reconciles through the server list and clears the stale thread')
})
