import assert from 'node:assert/strict'
import { errors } from 'playwright'
import { projectFlow, click, shot } from './pi-workspace.mjs'
import { select } from './select.mjs'
import { threadId } from './urls.mjs'

const first = '上午九点、40 人、东门'
const edited = '下午四点、83 人、北门'
const question = '请根据我刚改的这一版提取时间和人数'
const draft = ({ call }) =>
  call('draft_document', {
    title: '游园会进展报告',
    content: '# 游园会进展报告\n\n' + first,
    finish: true,
  })
const proposals = ({ call }) =>
  call('propose_tasks', {
    items: [
      { title: '联系志愿者', acceptance: '确认所有人收到通知' },
      { title: '布置场地', acceptance: '核对签到表' },
    ],
    finish: true,
  })
const value = (page) => page.getByLabel('Markdown 草稿')
const published = (page) => page.getByRole('button', { name: '打开文档', exact: true })
const tag = (page) => page.locator('.composer .draft-reference')
const sendBody = (page) =>
  page
    .waitForRequest((req) => req.url().endsWith('/chat') && req.method() === 'POST')
    .then((req) => req.postDataJSON())
const outputs = '**/messages/*/outputs'
async function heldRequest(page) {
  let release
  const blocked = new Promise((accept) => {
    release = accept
  })
  await page.route(outputs, async (route) => {
    await blocked
    await route.continue().catch(() => {})
  })
  return async () => {
    release()
    await page.unroute(outputs)
  }
}
async function devices({ a, f, account, send, post, project, base, model, urls }) {
  const rows = async (sql, params = []) => (await f.db.query(sql, params)).rows
  const count = async (table, name, title) =>
    (await rows('SELECT COUNT(*)::int n FROM ' + table + ' WHERE ' + name + '=$1', [title]))[0].n
  await f.db.query(
    `INSERT INTO ai_models(name,upstream,protocol,connection,enabled,capabilities,project)
    SELECT '复核模型','model-2',protocol,connection,true,capabilities,project FROM ai_models WHERE id=$1`,
    [model],
  )
  await f.db.query('UPDATE project_pi SET selectable=true')
  await click(a, 'Pi 助手')
  await send(a, '整理一份游园会进展报告', draft)
  const release = await heldRequest(a)
  const text = '# 游园会进展报告\n\n' + edited
  await value(a).fill(text)
  await tag(a).waitFor()
  const wire = sendBody(a)
  let seen
  await send(a, question, ({ messages, prompt }) => {
    seen = { messages: JSON.stringify(messages), prompt }
    return { text: prompt.includes(edited) ? '下午四点，83 人。' : '读取失败' }
  })
  assert.equal((await wire).reference.content, text)
  assert.ok(seen.prompt.includes(edited) && seen.prompt.includes('当前依据'))
  assert.ok(!seen.messages.includes(first))
  await release()
  await a.getByText('已同步', { exact: true }).first().waitFor()
  await shot(a, 'private-followup')
  await click(a, '展开对话')
  assert.equal(await value(a).inputValue(), text)
  assert.equal(await tag(a).count(), 1)
  await click(a, '查看原稿')
  await a.locator('dialog').getByText(new RegExp(first)).waitFor()
  await shot(a, 'private-original')
  await click(a, '关闭窗口')
  await a.reload()
  await tag(a).waitFor()
  assert.equal(await value(a).inputValue(), text)
  await tag(a).click()
  await send(a, '新话题，不要附带草稿', ({ messages }) => {
    seen = JSON.stringify(messages)
    return { text: '好的。' }
  })
  assert.ok(!seen.includes(edited) && !seen.includes('下午四点'))
  await a.getByLabel('引用草稿', { exact: true }).first().click()
  await tag(a).waitFor()
  await select(a, '选择模型', '复核模型')
  assert.equal(await tag(a).count(), 0)
  await send(a, '仅用新消息', ({ messages }) => {
    seen = JSON.stringify(messages)
    return { text: '已切换。' }
  })
  assert.ok(!seen.includes(edited) && !seen.includes(first))
  await select(a, '选择模型', 'orbit-test')
  assert.equal(await tag(a).count(), 0)
  await a.getByLabel('引用草稿', { exact: true }).first().click()
  await select(a, '资料范围', '仅消息与附件')
  assert.equal(await tag(a).count(), 0)
  await select(a, '资料范围', '任务、文档与白板')
  await a.getByLabel('引用草稿', { exact: true }).first().click()
  const savedURL = a.url()
  await click(a, '新对话')
  await tag(a).waitFor({ state: 'detached' })
  assert.equal(await value(a).count(), 0)
  await send(a, '单独的会话', ({ messages }) => {
    seen = JSON.stringify(messages)
    return { text: '下一件事。' }
  })
  assert.ok(!seen.includes(edited))
  await a.goto(savedURL)
  await tag(a).waitFor()
  await send(a, '再拟一个任务安排', proposals)
  const title = a.getByLabel('任务名称', { exact: true }).first()
  const newTitle = '联系五名志愿者'
  await title.fill(newTitle)
  await send(a, '根据这项任务的修改简述下一步', ({ prompt }) => {
    seen = prompt
    return { text: '确认联络安排。' }
  })
  assert.ok(seen.includes(newTitle) && !seen.includes(edited))
  await a.locator('.draft').getByLabel('引用草稿', { exact: true }).click()
  await send(a, '只复核文档草稿', ({ prompt }) => {
    seen = prompt
    return { text: '已核对。' }
  })
  assert.ok(seen.includes(edited) && !seen.includes(newTitle))
  await tag(a).click()
  await shot(a, 'reference-chosen')
  console.log(
    'PASS provider wire: immediate unsynced Markdown, immutable original, refresh, different model, scope, threads and edited task',
  )

  // One task fails at the transport boundary. The next click must never resubmit the successful one.
  const submissions = []
  await a.route(outputs, (route) => {
    const body = route.request().postDataJSON()
    if (body.publish) {
      submissions.push(body.title)
      if (body.title === '布置场地') return route.abort('failed')
    }
    return route.continue()
  })
  await click(a, '创建 2 个任务')
  await a.locator('.candidate .error').first().waitFor()
  await a
    .locator('.candidate button.text')
    .getByText(new RegExp(newTitle))
    .or(a.locator('.candidate button.text').filter({ hasText: newTitle }))
    .first()
    .waitFor()
  await shot(a, 'partial-task')
  await a.unroute(outputs)
  const retry = a.waitForRequest((req) => req.url().endsWith('/outputs') && req.postDataJSON().publish)
  await click(a, '创建 1 个任务')
  assert.equal((await retry).postDataJSON().title, '布置场地')
  await a.locator('.candidate button.text').nth(1).waitFor()
  assert.deepEqual(submissions, [newTitle, '布置场地'])
  const plain = await send(a, '起草游园会须知', () => ({ text: '# 游园会须知\n\n请从东门签到。' }))
  await plain.getByText('保存为文档').click()
  await a.locator('article').filter({ hasText: '请从东门签到' }).waitFor()
  const publicURL = a.url()
  const b = await account()
  await b.goto(savedURL)
  await published(b).first().waitFor()
  await b
    .locator('.candidate button.text')
    .filter({ hasText: new RegExp('#[0-9]+ ' + newTitle) })
    .waitFor()
  await shot(b, 'new-device')
  assert.equal(await value(b).inputValue(), text)
  assert.equal(await tag(b).count(), 0)
  const { code } = await post('/invites', {})
  const teammate = await account(true, '温晴')
  await click(teammate, '加入项目')
  await teammate.getByLabel('邀请码', { exact: true }).fill(code)
  await click(teammate, '加入')
  await teammate.locator('.board').waitFor()
  await teammate.locator('.card').filter({ hasText: newTitle }).waitFor()
  const thread = threadId(savedURL)
  const privateRead = await teammate.request.get(f.address + base + '/assistant/threads/' + thread)
  assert.ok([403, 404].includes(privateRead.status()))
  await teammate.goto(publicURL)
  await teammate.locator('article').filter({ hasText: '请从东门签到' }).waitFor()
  await teammate.locator('.cm-content').focus()
  await teammate.keyboard.press('Control+End')
  await teammate.keyboard.insertText('\n\n最新安排：请走林荫道入口。')
  await b.getByLabel('引用最新文档').click()
  const ref = sendBody(b)
  await send(b, '请检查同事刚刚补充的入口', ({ prompt }) => {
    seen = prompt
    return { text: '林荫道入口。' }
  })
  assert.deepEqual(Object.keys((await ref).reference).sort(), ['key', 'message'])
  assert.ok(seen.includes('最新安排：请走林荫道入口。') && seen.includes('共享文档'))
  await b.locator('.draft .response-actions button.text').first().click()
  await b.locator('article').filter({ hasText: edited }).waitFor()
  await a.goto(savedURL)
  await published(a).nth(1).waitFor()
  assert.equal(await count('resources', 'name', '游园会须知'), 1)
  assert.equal(await count('tasks', 'title', newTitle), 1)
  console.log(
    'PASS partial retry, ordinary answer, edited task, saved draft across fresh devices, private chat isolation and live shared-doc reread',
  )

  await click(a, '新对话')
  await send(a, '拟一份入场安排', ({ call }) =>
    call('draft_document', { title: '入场安排', content: '08:00 开始签到', finish: true }),
  )
  const raceURL = a.url()
  assert.notEqual(threadId(raceURL), thread)
  await b.goto(raceURL)
  await value(b).waitFor()
  assert.equal(urls.path(b.url()), urls.path(raceURL))
  const paused = await heldRequest(b)
  await value(b).fill('B 的安排：八点半')
  await value(a).fill('A 的安排：九点')
  await a.getByText('已同步', { exact: true }).waitFor()
  await click(b, '核对版本')
  const dialog = b.getByRole('dialog')
  await dialog.getByText('A 的安排：九点', { exact: true }).waitFor()
  await dialog.getByText('B 的安排：八点半', { exact: true }).waitFor()
  await shot(b, 'compare-drafts')
  await paused()
  await click(b, '用我的修改覆盖草稿')
  await a.waitForFunction(() => document.querySelector('.draft textarea')?.value.includes('八点半'))
  await b.getByText('已同步', { exact: true }).waitFor()

  // Lose both success responses. A second device and a retry must converge on the same row.
  const dropped = []
  // Wait for both devices to click before either can publish. Otherwise the
  // first device's SSE notification can replace the second device's button.
  let waiting
  async function bothReady() {
    if (waiting) {
      const resolve = waiting
      waiting = undefined
      resolve()
      return
    }
    await new Promise((resolve) => {
      waiting = resolve
    })
  }
  async function lose(page) {
    await page.route(outputs, async (route) => {
      if (!route.request().postDataJSON().publish) return route.continue()
      await bothReady()
      const res = await route.fetch()
      dropped.push(res.status())
      await bothReady()
      return route.abort()
    })
  }
  await Promise.all([lose(a), lose(b)])
  await Promise.all([click(a, '保存为文档'), click(b, '保存为文档')])
  // A peer's SSE confirmation can arrive before the lost HTTP response.
  // In that order the save action opens the new document immediately.
  const opened = (page) => page.locator('article').filter({ hasText: 'B 的安排：八点半' })
  await Promise.all(
    [a, b].map((p) => p.locator('.published, .output-tools .error').or(opened(p)).first().waitFor()),
  )
  await Promise.all([a, b].map((p) => p.unroute(outputs)))
  assert.deepEqual(dropped, [200, 200])
  const docs = await rows('SELECT id FROM resources WHERE project=$1 AND name=$2', [project, '入场安排'])
  assert.equal(docs.length, 1)
  const target = '/' + project + '/doc/' + docs[0].id
  await urls.refresh()
  if (urls.path(a.url()) !== target) {
    // A late publish event can navigate while Playwright waits for the retry
    // button to settle. Only the exact document is a valid alternative.
    try {
      await a
        .getByRole('button', { name: /^(保存为文档|打开文档)$/ })
        .first()
        .click({ timeout: 3000 })
    } catch (error) {
      if (!(error instanceof errors.TimeoutError) || urls.path(a.url()) !== target) throw error
    }
  }
  await opened(a).waitFor()
  await urls.wait(a, target)
  assert.equal(await count('resources', 'name', '入场安排'), 1)
  if (urls.path(b.url()) !== urls.path(raceURL)) {
    await opened(b).waitFor()
    await urls.wait(b, target)
    await b.goto(raceURL)
  }
  await b.reload()
  await published(b).waitFor()
  await send(b, '新增现场检查任务', ({ call }) =>
    call('propose_tasks', { items: [{ title: '现场检查', acceptance: '检查登记台' }], finish: true }),
  )
  await a.goto(raceURL)
  await a.locator('.candidate').waitFor()
  await Promise.all([lose(a), lose(b)])
  await Promise.all([click(a, '创建 1 个任务'), click(b, '创建 1 个任务')])
  await Promise.all(
    [a, b].map((p) =>
      p.waitForFunction(() => document.querySelector('.candidate button.text, .candidate .error')),
    ),
  )
  await Promise.all([a, b].map((p) => p.unroute(outputs)))
  assert.deepEqual(dropped, [200, 200, 200, 200])
  if (await a.getByText('创建 1 个任务', { exact: true }).count()) await click(a, '创建 1 个任务')
  await a.locator('.candidate button.text').waitFor()
  assert.equal(await count('tasks', 'title', '现场检查'), 1)
  console.log(
    'PASS different draft conflict, remote live sync, concurrent publish and dropped responses, one shared document and one task',
  )
}
await projectFlow(devices)
