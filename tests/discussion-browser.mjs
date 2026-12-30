import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { login } from './pi-session.mjs'
import { linkMap } from './urls.mjs'

process.env.PI_FORCE_OFF = '1'
const dir = await mkdtemp(join(tmpdir(), 'orbit-discussion-browser-'))
process.env.ORBIT_UPLOADS = dir
const { fixture } = await import('./fixture.mjs')
let f, browser
try {
  f = await fixture()
  const register = (name, nickname) => login(f, { name, nickname, password: randomUUID() }, 'register')
  const owner = await register('studio', '周闻')
  const peer = await register('jingshu', '顾静书')
  const member = (await peer('/me')).user
  const project = (await owner('/projects', { name: '二十四节气 · 影像叙事与动态设计' })).id
  const base = '/projects/' + project
  const path = '/' + project + '/discussion'
  const messages = base + '/messages'
  await peer('/projects/join', { code: (await owner(base + '/invites', {})).code })
  const task = await owner(base + '/tasks', { key: randomUUID(), title: '确认封面插画排版' })
  const board = await owner(base + '/board')
  const doc = board.resources.find((r) => r.kind === 'doc')
  const urls = await linkMap(f)
  const author = (body, refs = []) => peer(messages, { key: randomUUID(), body, refs })
  const errors = []
  browser = await chromium.launch({ channel: process.env.ORBIT_BROWSER || 'chrome' })
  const page = await browser.newPage({
    locale: 'zh-CN',
    viewport: { width: 1280, height: 820 },
    colorScheme: 'light',
    reducedMotion: 'no-preference',
  })
  page.setDefaultTimeout(9800)
  page.on('pageerror', (e) => errors.push(e.message))
  await page.context().addCookies([{ url: f.address, name: 'orbit', value: owner.cookie.split('=')[1] }])
  const room = page.getByRole('main', { name: '综合聊天室' })
  const field = room.getByLabel('消息内容')
  const feed = room.getByRole('region', { name: '消息记录' })
  const button = (scope, name) => scope.getByRole('button', { name, exact: true })
  const row = (id) => feed.locator('li[data-message-id="' + id + '"]')
  const send = button(room, '发送消息')
  const ready = () => room.locator('textarea:enabled').waitFor()
  const visit = async (suffix = '') => {
    await page.goto(urls.href(path + suffix))
    await ready()
    await page.evaluate(() => document.fonts.ready)
  }
  const action = async (id, label) => {
    await row(id).hover()
    await button(row(id), '更多消息操作').click()
    await button(row(id), label).click()
  }
  const request = async (trigger, method = 'POST', suffix = '') => {
    const received = page.waitForResponse(
      (r) => r.request().method() === method && new URL(r.url()).pathname === '/api' + messages + suffix,
    )
    await trigger()
    const response = await received
    assert.equal(response.status(), 200, await response.text())
    const data = await response.json()
    await row(data.id).waitFor()
    return data
  }
  const attach = async (kind, term) => {
    await button(room, '引用项目内容').click()
    const picker = room.getByRole('dialog', { name: '引用项目内容' })
    await button(picker, kind).click()
    const search = picker.getByRole('combobox')
    await search.fill(term)
    await picker.getByRole('option').first().waitFor()
    await search.press('Enter')
    await picker.waitFor({ state: 'hidden' })
  }
  const frames = () =>
    page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
  const bounds = async () => {
    const failed = await room.evaluate((el) => {
      const dimensions = []
      for (const part of [
        el,
        ...el.querySelectorAll(
          '.thread-history,.composer,.message-actions,.compose-tools,.links,.attachment,.entry,.body,.draft-context',
        ),
      ]) {
        if (part.clientWidth && part.scrollWidth > part.clientWidth + 1)
          dimensions.push([part.className, part.clientWidth, part.scrollWidth])
      }
      for (const visible of el.querySelectorAll(':popover-open')) {
        const rect = visible.getBoundingClientRect()
        if (
          rect.left < 0 ||
          rect.right > innerWidth + 1 ||
          rect.top < 0 ||
          rect.bottom > innerHeight + 1
        )
          dimensions.push([visible.className, rect.left, rect.right, rect.top, rect.bottom])
      }
      return dimensions
    })
    assert.deepEqual(failed, [])
  }
  await visit()
  await room.getByText('和项目成员聊一聊').waitFor()
  assert.equal(await send.isDisabled(), true)
  await field.fill('春分草图')
  await field.dispatchEvent('keydown', { key: 'Enter', code: 'Enter', isComposing: true, bubbles: true })
  await field.press('Shift+Enter')
  await button(room, '提及成员').click()
  await page.keyboard.insertText('静书')
  await room.getByRole('option', { name: /顾静书/ }).waitFor()
  await field.press('Enter')
  assert.equal(await field.inputValue(), '春分草图\n@jingshu ')
  await page.keyboard.insertText('请查收第一稿')
  await attach('文档', doc.name)
  await attach('任务', '封面插画')
  const original = await request(() => field.press('Enter'))
  assert.equal(original.body, '春分草图\n@jingshu 请查收第一稿')
  assert.deepEqual(original.mentions, [member.id])
  assert.deepEqual(
    original.refs.map(({ kind, id }) => [kind, id]),
    [
      ['doc', doc.id],
      ['task', task.id],
    ],
  )
  assert.equal(await row(original.id).locator('mark').textContent(), '@jingshu')
  await row(original.id).locator('.links button').filter({ hasText: '确认封面插画排版' }).click()
  await page.locator('.detail').waitFor()
  await page.goBack()
  await page.locator('.detail').waitFor({ state: 'hidden' })
  await row(original.id).locator('.links button').filter({ hasText: doc.name }).click()
  await urls.wait(page, '/' + project + '/doc/' + doc.id)
  await page.locator('article .cm-content').first().waitFor()
  await page.goBack()
  await ready()
  const menu = button(row(original.id), '更多消息操作')
  await menu.focus()
  await menu.press('ArrowDown')
  assert.equal(await page.evaluate(() => document.activeElement.textContent.trim()), '回复')
  await page.keyboard.press('Escape')
  assert.equal(await menu.getAttribute('aria-expanded'), 'false')
  await action(original.id, '回复')
  await field.fill('同意这一版')
  await action(original.id, '编辑消息')
  assert.equal(await field.inputValue(), original.body)
  await field.fill('已更新的春分草图')
  const updated = await request(() => button(room, '保存修改').click(), 'PATCH', '/' + original.id)
  assert.equal(updated.version, original.version + 1)
  assert.equal(await field.inputValue(), '同意这一版')
  const reply = await request(() => send.click())
  assert.equal(reply.reply.id, original.id)
  assert.equal(reply.reply.body, updated.body)
  await row(reply.id).locator('.quote').click()
  await row(original.id).and(page.locator('.highlighted')).waitFor()
  await action(original.id, '撤回消息')
  const withdrawn = await request(() => button(page, '确认撤回').click(), 'DELETE', '/' + original.id)
  assert.equal(withdrawn.withdrawn, true)
  await row(reply.id).getByText('原消息已撤回').waitFor()
  assert.equal(await room.getByText(updated.body, { exact: true }).count(), 0)
  console.log(
    'PASS keyboard composition, nickname mentions, quotes, edits, draft restoration, task references and withdrawal',
  )

  const unavailable = await author('请核对今晚的说明')
  await action(unavailable.id, '回复')
  await field.fill('未发出的回复')
  await peer(messages + '/' + unavailable.id, { version: unavailable.version }, 200, 'DELETE')
  await room.getByText(/原消息已撤回，请先取消回复/).waitFor()
  assert.ok(await send.isDisabled())
  await button(room, '取消回复').click()
  assert.equal(await field.inputValue(), '未发出的回复')
  await field.fill('')

  // Exercise a lost response after a real commit. The exact same retry must
  // reconcile the existing message even if its event reached us first.
  const endpoint = f.address + '/api' + messages
  let lost
  const intercept = async (route) => {
    if (route.request().method() !== 'POST' || lost) return route.continue()
    lost = await (await route.fetch()).json()
    await route.abort('failed')
  }
  await page.route(endpoint, intercept)
  await field.fill('待确认的消息')
  await send.click()
  await room.locator('.warning').waitFor()
  assert.equal(await field.inputValue(), '待确认的消息')
  await page.unroute(endpoint, intercept)
  const recovered = await request(() => send.click())
  assert.equal(recovered.id, lost.id)
  assert.equal((await peer(messages)).items.filter((item) => item.body === recovered.body).length, 1)
  await action(recovered.id, '编辑消息')
  await field.fill('本地编辑中的内容')
  await owner(
    messages + '/' + recovered.id,
    { version: recovered.version, body: '另一端已修改', refs: [] },
    200,
    'PATCH',
  )
  await button(room, '重新载入').waitFor()
  assert.equal(await field.inputValue(), '本地编辑中的内容')
  assert.ok(await button(room, '保存修改').isDisabled())
  await button(room, '重新载入').click()
  assert.equal(await field.inputValue(), '另一端已修改')
  await field.press('Escape')
  assert.equal(await field.inputValue(), '')
  console.log('PASS live withdrawal in compose, ambiguous send retry and cross-client edit conflict')

  const longName = '春分分镜及封面插画·' + '调整顺序与留白'.repeat(6) + '（校样）.tar.gz'
  const file = {
    name: longName,
    mimeType: 'application/octet-stream',
    buffer: Buffer.from('original project files'),
  }
  const choose = async () => {
    const opening = page.waitForEvent('filechooser')
    await button(room, '上传到共享文件').click()
    await (await opening).setFiles(file)
  }
  await choose()
  await button(room, '移除引用 ' + longName).waitFor()
  const shared = await request(() => send.click())
  assert.equal(shared.body, '')
  assert.equal(shared.refs[0].name, longName)
  const files = async () => (await peer(base + '/files')).entries
  const uploaded = (await files()).find((item) => item.id === shared.refs[0].id)
  assert.equal(uploaded.name, longName)
  await row(shared.id).locator('.links button').click()
  const preview = page.getByRole('dialog', { name: '文件预览' })
  await preview.getByRole('heading', { name: longName, level: 2 }).waitFor()
  const downloading = page.waitForEvent('download')
  await button(preview, '下载此版本').click()
  const download = await downloading
  assert.equal(download.suggestedFilename(), longName)
  assert.deepEqual(await readFile(await download.path()), file.buffer)
  await button(preview, '关闭预览').click()
  await preview.waitFor({ state: 'hidden' })
  await choose()
  await button(page, '保留两份').waitFor()
  assert.ok(await send.isDisabled())
  await button(page, '保留两份').click()
  await room.getByRole('button', { name: /^移除引用 / }).waitFor()
  const duplicate = await request(() => send.click())
  assert.notEqual(duplicate.refs[0].id, uploaded.id)
  assert.equal((await files()).filter((item) => !item.trashed).length, 2)
  await attach('共享文件', longName)
  await field.fill('看一下这个版本')
  const lookup = await request(() => send.click())
  assert.equal(lookup.refs[0].id, uploaded.id)
  await owner(base + '/files/batch', { action: 'trash', ids: [uploaded.id], key: randomUUID() })
  await row(shared.id).getByText('文件不可用').waitFor()
  assert.ok(await row(lookup.id).locator('.links button').isDisabled())
  const closeTray = button(page, '关闭上传记录')
  if (await closeTray.isVisible()) await closeTray.click()
  console.log(
    'PASS upload, conflict decision, project file lookup, reference-only send, original-name download and trashed links',
  )

  const failUpload = f.address + '/api' + base + '/files/upload**'
  await page.route(failUpload, (route) => route.abort('failed'), { times: 1 })
  await field.fill('附件说明')
  await field.evaluate((el) => {
    const clipboardData = new DataTransfer()
    clipboardData.items.add(new File(['paste'], '粘贴素材.orbit'))
    el.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }))
  })
  const retryUpload = button(page.locator('.file-transfers'), '重试')
  await retryUpload.waitFor()
  assert.ok(await send.isDisabled())
  await retryUpload.click()
  await button(room, '移除引用 粘贴素材.orbit').waitFor()
  await room.evaluate((el) => {
    const dataTransfer = new DataTransfer()
    dataTransfer.items.add(new File(['drop'], '拖入素材.orbit'))
    for (const event of ['dragover', 'drop'])
      el.dispatchEvent(new DragEvent(event, { bubbles: true, cancelable: true, dataTransfer }))
  })
  await button(room, '移除引用 拖入素材.orbit').waitFor()
  const filesMessage = await request(() => send.click())
  assert.deepEqual(
    filesMessage.refs.map((r) => r.name),
    ['粘贴素材.orbit', '拖入素材.orbit'],
  )
  assert.equal(filesMessage.body, '附件说明')
  if (await closeTray.isVisible()) await closeTray.click()
  await field.fill('先保留这条草稿')
  await attach('文档', doc.name)
  await page.context().setOffline(true)
  await room.getByText('当前离线').waitFor()
  assert.ok(await field.isDisabled())
  assert.equal(await field.inputValue(), '')
  assert.equal(await room.getByText(doc.name, { exact: true }).count(), 0)
  await page.context().setOffline(false)
  await ready()
  assert.equal(await field.inputValue(), '先保留这条草稿')
  await action(filesMessage.id, '编辑消息')
  assert.equal(await field.inputValue(), filesMessage.body)
  await page.context().setOffline(true)
  await room.getByText('当前离线').waitFor()
  assert.equal(await feed.locator('li[data-message-id]').count(), 0)
  assert.equal(await room.getByText(doc.name, { exact: true }).count(), 0)
  assert.equal(await field.count(), 0)
  assert.ok(await button(room, '保存修改').isDisabled())
  await owner(messages + '/' + filesMessage.id, { version: filesMessage.version }, 200, 'DELETE')
  await page.context().setOffline(false)
  await ready()
  assert.equal(await field.inputValue(), '先保留这条草稿')
  await button(room, '移除引用 ' + doc.name).click()
  await field.fill('')
  assert.equal(await row(filesMessage.id).getByText(filesMessage.body, { exact: true }).count(), 0)
  console.log(
    'PASS attachment retry, paste, drag and drop, gated reconnect and withdrawal during editing',
  )

  const longText = '排版检查 ' + ('a'.repeat(182) + '\n').repeat(20)
  await feed.evaluate((el) => (el.scrollTop = el.scrollHeight))
  await frames()
  const tall = await author(longText, [
    { kind: 'task', id: task.id },
    { kind: 'file', id: duplicate.refs[0].id },
  ])
  await row(tall.id).waitFor()
  await button(room, '1 条新消息').waitFor()
  await page.waitForTimeout(420)
  const top = (await row(tall.id).boundingBox()).y - (await feed.boundingBox()).y
  assert.ok(top >= 0 && top < 90, 'a tall message must start on screen')
  assert.ok(
    (await owner(messages)).readThrough < tall.id,
    'the end of a tall message is unread until seen',
  )
  const acknowledged = page.waitForResponse(
    (r) =>
      r.request().method() === 'POST' &&
      r.url() === endpoint + '/read' &&
      r.request().postDataJSON().through === tall.id,
  )
  await button(room, '1 条新消息').click()
  await acknowledged
  await page.evaluate(() => localStorage.setItem('orbit-font', 'larger'))
  await page.setViewportSize({ width: 320, height: 700 })
  await page.emulateMedia({ colorScheme: 'dark' })
  await visit('?message=' + tall.id)
  await row(tall.id).waitFor()
  assert.equal(await page.evaluate(() => document.documentElement.dataset.font), 'larger')
  await field.fill('a'.repeat(4001))
  await room.getByText('消息太长，请分段发送。').waitFor()
  assert.ok(await send.isDisabled())
  await bounds()
  await field.fill('待发送的内容')
  await attach('共享文件', '留白')
  await bounds()
  await button(room, '引用项目内容').click()
  await frames()
  await bounds()
  await page.keyboard.press('Escape')
  await field.fill('@静')
  await room.getByRole('option').waitFor()
  await frames()
  await bounds()
  await field.press('Escape')
  assert.equal(await room.getByRole('option').count(), 0)
  await page.evaluate(() => localStorage.removeItem('orbit-font'))
  await page.setViewportSize({ width: 1240, height: 804 })
  await page.emulateMedia({ colorScheme: 'light' })
  console.log('PASS long text, filenames, picker bounds and mention controls at 320px and 125% text')

  const history = []
  for (let i = 1; i <= 72; i++) history.push(await author('分镜校对记录 ' + i))
  const last = history.at(-1)
  await owner(messages + '/read', { through: last.id })
  await visit()
  await row(last.id).waitFor()
  const older = button(room, '加载更早消息')
  await older.scrollIntoViewIfNeeded()
  await frames()
  const first = feed.locator('li[data-message-id]').first()
  const anchor = Number(await first.getAttribute('data-message-id'))
  const y = async () => (await row(anchor).boundingBox()).y
  const before = await y()
  await older.click()
  await row(history[0].id).waitFor()
  await frames()
  assert.ok(Math.abs((await y()) - before) < 3, 'reading position moved after prepending older messages')
  const incoming = await author('到达时保持阅读位置')
  await row(incoming.id).waitFor()
  await button(room, '1 条新消息').waitFor()
  assert.ok(Math.abs((await y()) - before) < 3, 'new messages moved the reader')
  await button(room, '1 条新消息').click()
  await frames()
  const distance = () => feed.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop)
  assert.ok((await distance()) < 2)
  await page.evaluate(() => {
    window.arrivals = []
    document.addEventListener('animationstart', (event) => {
      if (event.target.matches('li[data-message-id]'))
        window.arrivals.push(event.target.dataset.messageId)
    })
  })
  const arrived = await author('跟随最新消息')
  await page.waitForFunction((id) => window.arrivals.includes(String(id)), arrived.id)
  assert.ok((await distance()) < 2)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const still = await author('减少动态效果')
  await row(still.id).waitFor()
  await frames()
  assert.ok(!(await page.evaluate((id) => window.arrivals.includes(String(id)), still.id)))
  await visit('?message=' + history[1].id)
  await row(history[1].id).and(page.locator('.highlighted')).waitFor()
  await button(room, '加载后续消息').click()
  await row(still.id).waitFor()
  await frames()
  await bounds()
  // Keep an editor and a failed upload open while the project loses access.
  // Neither disabled controls nor an orphaned transfer tray may expose text.
  const privateMessage = await author('仅项目成员能看到的原文', [{ kind: 'task', id: task.id }])
  const memberPage = await browser.newPage({ locale: 'zh-CN' })
  memberPage.setDefaultTimeout(9800)
  memberPage.on('pageerror', (e) => errors.push(e.message))
  await memberPage
    .context()
    .addCookies([{ url: f.address, name: 'orbit', value: peer.cookie.split('=')[1] }])
  await memberPage.goto(urls.href(path + '?message=' + privateMessage.id))
  const privateRow = memberPage.locator('li[data-message-id="' + privateMessage.id + '"]')
  await privateRow.hover()
  await button(privateRow, '更多消息操作').click()
  await button(privateRow, '编辑消息').click()
  const privateField = memberPage.getByLabel('消息内容')
  const draftText = '仅当前编辑器中的草稿'
  const uploadName = '断网时的临时上传.orbit'
  await privateField.fill(draftText)
  await memberPage.route(failUpload, (route) => route.abort('failed'))
  await memberPage.getByLabel('选择上传文件').setInputFiles({ ...file, name: uploadName })
  const tray = memberPage.locator('.file-transfers')
  await button(tray, '重试').waitFor()
  assert.ok((await tray.innerText()).includes(uploadName))
  const pendingUploads = (count) =>
    memberPage.waitForFunction(
      (expected) =>
        new Promise((resolve, reject) => {
          const open = indexedDB.open('orbit-upload-queue')
          open.onerror = () => reject(open.error)
          open.onsuccess = () => {
            const request = open.result.transaction('pending').objectStore('pending').count()
            request.onsuccess = () => resolve(request.result === expected)
            request.onerror = () => reject(request.error)
            open.result.close()
          }
        }),
      count,
    )
  await pendingUploads(1)
  const noPrivateContent = async () => {
    const leaks = await memberPage.evaluate(
      (names) => {
        const content = [
          document.body.textContent,
          ...[...document.querySelectorAll('input,textarea,[title],[aria-label],[data-tip]')].map((el) =>
            [el.value, el.title, el.getAttribute('aria-label'), el.dataset.tip].join(' '),
          ),
        ].join(' ')
        return names.filter((n) => content.includes(n))
      },
      [draftText, uploadName, privateMessage.body, privateMessage.refs[0].name],
    )
    assert.deepEqual(leaks, [])
  }
  await memberPage.context().setOffline(true)
  await memberPage.getByText('当前离线').waitFor()
  await noPrivateContent()
  await memberPage.context().setOffline(false)
  await button(tray, '重试').waitFor()
  assert.equal(await privateField.inputValue(), draftText)
  const membership = base + '/members/' + member.id
  const handoff = await owner(membership + '/handoff')
  await owner(membership + '/remove', {
    version: handoff.target.version,
    projectVersion: handoff.projectVersion,
    tasks: [],
  })
  await memberPage.locator('.home').waitFor()
  await noPrivateContent()
  await pendingUploads(0)
  await memberPage.close()
  await page.bringToFront()
  console.log(
    'PASS unpublished text, titles and failed upload names hidden offline and cleared after removal',
  )
  await owner(base + '/archive', { version: (await owner(base + '/board')).project.version })
  await room.getByText('项目已归档，仅可查看消息').waitFor()
  assert.equal(await field.count(), 0)
  const readOnly = row(history[1].id)
  await button(readOnly, '更多消息操作').click()
  await button(readOnly, '复制消息').waitFor()
  assert.equal(await button(readOnly, '回复').count(), 0)
  assert.equal(await button(readOnly, '转为任务').count(), 0)
  assert.deepEqual(errors, [])
  console.log(
    'PASS bidirectional history, position retention, live follow, motion preferences and archived read-only state',
  )
} finally {
  await browser?.close()
  await f?.cleanup()
  await rm(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 })
}
