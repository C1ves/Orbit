import { mkdtemp, mkdir, rm, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { linkMap } from './urls.mjs'
import { button, click, projectFlow } from './pi-workspace.mjs'
import { mapFile, plan, noteFile, audioFile } from './files-samples.mjs'
import { select } from './select.mjs'
import { openDocument } from './open-document.mjs'

const testDir = await mkdtemp(join(tmpdir(), 'orbit-uploads-'))
process.env.ORBIT_UPLOADS = testDir
const root = 'test-results/files'
await mkdir(root, { recursive: true })
const summary = {
  stage: 'shared-files',
  provider: 'in-process synthetic responses',
  screens: [],
  assertions: [],
}
const passed = (msg) => {
  console.log('PASS', msg)
  summary.assertions.push(msg)
}
const checksum = (b) => createHash('sha256').update(b).digest('hex')
async function shot(page, name) {
  await page.evaluate(async () => {
    await document.fonts.ready
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
  })
  const collapsed = await page.evaluate(() =>
    Array.from(
      document.querySelectorAll(
        '.files-browser,.files-heading,.file-tools,.library-options,.file-scroll,dialog[open],.preview-layout,.preview-controls,.pick-content,.transfer-list,.file-grant',
      ),
    )
      .filter((e) => e.clientWidth && e.scrollWidth > e.clientWidth + 2)
      .map((el) => [el.className, el.clientWidth, el.scrollWidth]),
  )
  assert.deepEqual(collapsed, [], 'Overflow in ' + name + ' ' + JSON.stringify(collapsed))
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await page.screenshot({ path: root + '/' + name + '.png', animations: 'disabled' })
  summary.screens.push({ name, ...page.viewportSize() })
}
async function attach(p, files, buttonName = '上传文件') {
  const chooser = p.waitForEvent('filechooser')
  await click(p, buttonName)
  await (await chooser).setFiles(files)
}
const navigate = (p, name) =>
  p.getByRole('navigation', { name: '工作区' }).getByRole('button', { name, exact: true }).click()
const menu = (p, name, action) => click(p, '更多操作 · ' + name).then(() => click(p, action))
const uploadTray = (p) => p.locator('.file-transfers')
const pdfPage = (p, n) => p.getByLabel('PDF 第 ' + n + ' 页', { exact: true }).waitFor()
const close = async (p) => {
  await click(p, '关闭预览')
  await p.locator('.file-preview').waitFor({ state: 'detached' })
}
const folder = async (p, name) => {
  await click(p, '新建文件夹')
  await p.getByLabel('文件夹名称').fill(name)
  await click(p, '创建')
  await button(p, '打开文件夹 · ' + name).waitFor()
}
const pick = (p, name) => p.locator('.pick-content button').filter({ hasText: name }).click()
const completed = async (p) => {
  await uploadTray(p).locator('.ok').first().waitFor()
  await uploadTray(p).getByRole('button', { name: '关闭上传记录' }).click()
}
const firstPlan = plan(),
  secondPlan = plan(true),
  firstImage = mapFile(),
  secondImage = mapFile(true)
const folderName = '项目资料'
const longName = '校园开放日网站 · 线上预约及现场接待流程复盘和跨部门协作任务清单（十二月最终校样）.md'
const sizes = [
  [1440, 'light'],
  [1280, 'dark'],
  [1024, 'light'],
  [390, 'light'],
  [320, 'dark'],
]
async function resize(p, width, scheme) {
  await p.setViewportSize({ width, height: width < 550 ? 780 : 900 })
  await p.emulateMedia({ colorScheme: scheme })
  await p.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
}
async function run({ a, f, project, base, joinProject, post, upstream, send, account, browser }) {
  summary.engine = browser.version()
  const b = await joinProject('许晨')
  await resize(a, 1440, 'light')
  const library = async () => (await a.request.get(f.address + base + '/files')).json()
  const getFile = async (name) => (await library()).entries.find((e) => !e.trashed && e.name === name)
  const external = []
  for (const page of [a, b]) {
    page.on('request', (r) => {
      if (r.url().includes('orbit.invalid')) external.push(r.url())
    })
  }
  try {
    await Promise.all([navigate(a, '共享文件'), navigate(b, '共享文件')])
    await b.getByText('还没有共享文件').waitFor()
    await shot(b, 'empty')
    for (const name of ['设计素材', '交付成果', folderName]) await folder(a, name)
    await click(a, '展开共享文件夹')
    await click(a, '打开文件夹 · ' + folderName)
    await a.locator('.library-empty h2').getByText('文件夹为空').waitFor()
    await click(b, '打开文件夹 · ' + folderName)
    await b.getByText('文件夹为空').waitFor()
    await attach(a, [firstPlan, firstImage, noteFile(), noteFile(longName), audioFile()])
    await completed(a)
    const pdf = await getFile(firstPlan.name),
      picture = await getFile(firstImage.name)
    assert.ok(pdf.version && picture.version)
    await button(b, '预览 · ' + firstPlan.name).waitFor()
    await b.locator('.file-art img').evaluate((img) => img.decode())
    await shot(a, 'library-owner')
    await click(b, '列表视图')
    await shot(b, 'library-peer')
    await click(b, '预览 · 活动方案.pdf')
    await pdfPage(b, 1)
    await click(b, '下一页')
    await pdfPage(b, 2)
    await shot(b, 'pdf-peer-v1')
    await click(b, '版本与详情')
    assert.equal(await b.locator('.version-actions').count(), 0)
    await close(b)
    await click(b, '预览 · 志愿者手册.md')
    await b.locator('.file-reading h1').getByText('志愿者手册').waitFor()
    await click(b, '源码')
    await b
      .locator('.file-reading pre')
      .getByText(/^# 志愿者手册/)
      .waitFor()
    assert.deepEqual(external, [])
    assert.equal(await b.evaluate(() => window.remote), undefined)
    await close(b)
    await click(b, '预览 · 现场录音.wav')
    await b.locator('audio').evaluate(async (media) => {
      if (media.readyState === 0)
        await new Promise((r) => media.addEventListener('loadedmetadata', r, { once: true }))
      media.currentTime = 2
    })
    await b.waitForFunction(() => document.querySelector('audio')?.currentTime === 2)
    await close(b)
    passed(
      'Two independent signups and project join, nested folder, multi-upload, peer SSE, PDF page 2, sanitized Markdown and audio seek',
    )
    await click(a, '更多操作 · 活动方案.pdf')
    await shot(a, 'menu')
    await a.keyboard.press('Escape')
    for (const [width, theme] of sizes) {
      await resize(b, width, theme)
      await shot(b, 'list-' + width + '-' + theme)
      await click(b, '网格视图')
      await shot(b, 'grid-' + width + '-' + theme)
      if (width < 500) {
        await click(b, '更多操作 · 活动方案.pdf')
        await shot(b, 'menu-' + width)
        await b.keyboard.press('Escape')
        await click(b, '预览 · 活动方案.pdf')
        await pdfPage(b, 1)
        await shot(b, 'pdf-' + width)
        await click(b, '版本与详情')
        await shot(b, 'details-' + width)
        await close(b)
      }
      await click(b, '列表视图')
    }
    await resize(b, 1280, 'light')
    await b.getByLabel('搜索文件', { exact: true }).fill('活动')
    await click(b, '预览 · 活动方案.pdf')
    await pdfPage(b, 1)
    await b.goBack()
    await b.locator('.file-preview').waitFor({ state: 'detached' })
    assert.equal(await b.getByLabel('搜索文件', { exact: true }).inputValue(), '活动')
    await b.reload()
    await button(b, '预览 · 活动方案.pdf').waitFor()
    assert.equal(await b.getByLabel('搜索文件', { exact: true }).inputValue(), '活动')
    assert.equal(await button(b, '列表视图').getAttribute('aria-pressed'), 'true')
    await b.getByLabel('搜索文件', { exact: true }).fill('')
    await select(b, '文件类型', '图片')
    assert.equal(await b.locator('.file-item').count(), 1)
    await select(b, '文件类型', '全部类型')
    passed(
      'View, search and path persist across Back and reload. Desktop, rail, 390 and 320, two themes, file menu and version drawer',
    )
    await navigate(a, '任务看板')
    await click(a, '新建任务')
    await a.getByLabel('任务名称', { exact: true }).fill('核对志愿者集合地点')
    await a.getByLabel('描述', { exact: true }).fill('比对导览图与活动方案第二页，核对集合时间与入口。')
    await select(a, '负责人', '许晨 · @xu_chen')
    await click(a, '创建任务')
    await navigate(b, '任务看板')
    await b.locator('.card').first().click()
    await click(b, '开始任务')
    await click(b, '从共享文件选择')
    await pick(b, folderName)
    await shot(b, 'attach-picker')
    await pick(b, firstPlan.name)
    await a.locator('.task-attachment').first().waitFor()
    await attach(b, noteFile('核对记录.md', '已核对活动方案第二页。'), '上传附件')
    await completed(b)
    await a.locator('.task-attachment').nth(1).waitFor()
    await click(b, '提交验收')
    await click(a, '验收通过')
    await b
      .locator('.task-attachment')
      .filter({ hasText: /v1 · .*验收版/ })
      .nth(1)
      .waitFor()
    await shot(b, 'after-acceptance')
    assert.equal((await library()).links.find((l) => l.file === pdf.id).acceptedVersion, pdf.version)
    await click(a, '归档任务')
    await b.locator('.card').waitFor({ state: 'hidden' })
    await click(a, '视图选项')
    await a.getByText(/显示已归档/).click()
    await a.keyboard.press('Escape')
    await a.locator('.card .archived-tag').click()
    await click(a, '取消归档')
    await b.locator('.card').first().waitFor()
    if (await button(a, '关闭面板').isVisible()) await click(a, '关闭面板')
    await click(b, '关闭面板')
    passed(
      'Peer attaches shared PDF and uploads new Markdown to a task, owner accepts and archives, then unarchives without losing links',
    )
    await linkedFlow({
      a,
      b,
      f,
      pdf,
      picture,
      project,
      base,
      post,
      upstream,
      send,
      library,
      getFile,
      account,
    })
  } catch (e) {
    for (const [label, p] of [
      ['owner', a],
      ['peer', b],
    ])
      if (!p.isClosed()) {
        await p.screenshot({ path: root + '/failed-' + label + '.png' }).catch(() => {})
        const msg = await p
          .locator('.error:visible,.toast:visible,[role=alert]:visible')
          .allInnerTexts()
          .catch(() => [])
        console.log(
          label,
          msg.map((s) => s.slice(0, 150)),
        )
      }
    throw e
  }
}

async function linkedFlow(ctx) {
  const { a, b, pdf, picture, project, f, base, getFile, library } = ctx
  const pinned = (p) => p.locator('.canvas-image[data-file="' + picture.id + '"][data-state=ready]')
  const doc = (p, version) =>
    p
      .locator(
        '.md-file[data-file="' +
          pdf.id +
          '"]' +
          (version ? '[data-version="' + version + '"]' : ':not([data-version])'),
      )
      .first()
  const taskRow = b.locator('.task-attachment[data-file="' + pdf.id + '"]')
  const body = b.locator('article .cm-content')
  await Promise.all([openDocument(a), openDocument(b)])
  await body.focus()
  await b.keyboard.press('Control+End')
  await b.keyboard.press('Enter')
  await b.keyboard.insertText('当日接待以本文件为准　')
  await click(b, '更多')
  await click(b, '插入共享文件')
  await pick(b, folderName)
  await pick(b, firstPlan.name)
  await doc(a).waitFor()
  await doc(b).click()
  await pdfPage(b, 1)
  await click(b, '版本与详情')
  await b.context().grantPermissions(['clipboard-write', 'clipboard-read'], { origin: f.address })
  await b.bringToFront()
  await click(b, '复制 v1 链接')
  const permalink = await b.evaluate(() => navigator.clipboard.readText())
  const link = new URL(permalink)
  assert.equal(link.origin, f.address)
  assert.equal(link.hash, '')
  assert.ok(link.pathname.startsWith('/p/') && link.pathname.includes('/file/'))
  const urls = await linkMap(f)
  assert.equal(permalink, urls.href('/' + project + '/files?file=' + pdf.id + '&v=' + pdf.version))
  await close(b)
  await body.focus()
  await b.keyboard.press('Control+End')
  await b.keyboard.press('Enter')
  await b.keyboard.insertText('验收留档　')
  await b.keyboard.press('Control+v')
  await doc(a, pdf.version).waitFor()
  await b.locator('.sync.success').waitFor()
  await shot(b, 'doc-references')
  await Promise.all([navigate(a, '在线白板'), navigate(b, '在线白板')])
  await b.locator('.surface[data-ready=true]').waitFor()
  await click(b, '插入图片')
  await click(b, '从共享文件选择')
  await pick(b, folderName)
  await pick(b, firstImage.name)
  await pinned(a).waitFor()
  assert.equal(Number(await pinned(a).getAttribute('data-version')), picture.version)
  await shot(a, 'canvas-owner')
  await navigate(a, '共享文件')
  await click(a, '打开文件夹 · ' + folderName)
  await attach(a, secondImage)
  await click(a, '更新版本')
  await completed(a)
  const updated = await getFile(firstImage.name)
  assert.equal(updated.number, 2)
  await button(b, '更新至最新版').waitFor()
  assert.equal(Number(await pinned(b).getAttribute('data-version')), picture.version)
  await click(b, '更新至最新版')
  await b.locator('.canvas-image[data-state=ready][data-version="' + updated.version + '"]').waitFor()
  await shot(b, 'canvas-peer')
  await openDocument(b)
  await shot(b, 'after-immediate-switch')
  await attach(a, secondPlan)
  await button(a, '更新版本').waitFor()
  await shot(a, 'update-choice')
  await click(a, '更新版本')
  await completed(a)
  const rev = await getFile(firstPlan.name)
  assert.equal(rev.id, pdf.id)
  assert.equal(rev.number, 2)
  await doc(b).getByText('v2').waitFor()
  await shot(b, 'doc-versions')
  await doc(b).click()
  await pdfPage(b, 1)
  assert.equal(await b.locator('.revision-button').innerText(), 'v2')
  await close(b)
  await doc(b, pdf.version).click()
  await pdfPage(b, 1)
  assert.equal(await b.locator('.revision-button').innerText(), 'v1')
  await close(b)
  await navigate(b, '任务看板')
  await b.locator('.card').first().click()
  await taskRow.getByText('验收版 v1').waitFor()
  await shot(b, 'task-versions')
  await click(b, '验收版 v1')
  await pdfPage(b, 1)
  await click(b, '下一页')
  await pdfPage(b, 2)
  await shot(b, 'task-approved-old')
  await close(b)
  await click(b, '最新版 v2')
  await pdfPage(b, 1)
  await click(b, '下一页')
  await pdfPage(b, 2)
  await click(b, '版本与详情')
  await shot(b, 'task-new-version')
  passed(
    'Document live link and pasted version link, canvas inserted by peer, manual image update, task acceptance v1 compared with current v2',
  )
  await piFlow(ctx, rev)
  await navigate(a, '共享文件')
  await click(a, '打开文件夹 · ' + folderName)
  await menu(a, firstPlan.name, '重命名')
  const newName = '活动方案 · 现场执行.pdf'
  await a.getByLabel('文件名称').fill(newName)
  await click(a, '保存')
  await menu(a, newName, '移动到')
  await pick(a, '交付成果')
  await click(a, '移动到这里')
  await button(a, '预览 · ' + newName).waitFor({ state: 'hidden' })
  await navigate(a, '共享文件')
  await click(a, '打开文件夹 · 交付成果')
  await openDocument(b)
  await doc(b).click()
  await pdfPage(b, 1)
  assert.equal(await b.locator('.file-preview h2').innerText(), newName)
  await close(b)
  await menu(a, newName, '移至回收站')
  await a.locator('.decision-button').click()
  await doc(b).getByText('已移至回收站').waitFor()
  await shot(b, 'doc-recycled')
  await click(a, '回收站')
  await menu(a, newName, '永久删除')
  const confirmation = a.getByRole('dialog', { name: '永久删除？' })
  await confirmation.getByText(/核对志愿者集合地点/).waitFor()
  assert.match(await confirmation.innerText(), /项目说明/)
  await shot(a, 'purge-impact')
  await click(a, '取消')
  await menu(a, newName, '恢复')
  await doc(b).getByText('v2').waitFor()
  await a.keyboard.press('Control+k')
  await a.getByRole('combobox', { name: '搜索与命令' }).fill('现场执行')
  await a.getByRole('option').filter({ hasText: newName }).first().click()
  await pdfPage(a, 1)
  await click(a, '版本与详情')
  await click(a, '恢复 v1')
  await a.locator('.decision-button').click()
  await button(a, '查看 v3').waitFor()
  await pdfPage(a, 1)
  await doc(b).getByText('v3').waitFor()
  await shot(a, 'history-restored')
  await close(a)
  const restored = await getFile(newName)
  assert.equal(restored.id, pdf.id)
  assert.equal(restored.number, 3)
  assert.equal((await library()).links.find((l) => l.file === pdf.id).acceptedVersion, pdf.version)
  const versions = await (
    await a.request.get(f.address + base + '/files/' + pdf.id + '/versions')
  ).json()
  assert.deepEqual(
    versions.versions.map((v) => v.number),
    [3, 2, 1],
  )
  assert.equal(versions.versions[0].restoredFrom, pdf.version)
  passed(
    'Rename, move, trash reference warning, exact project search, restore and publish v3 from v1, stable task pin',
  )
  await resilience(ctx, restored)
}

async function piFlow({ b, send, upstream, f, project, pdf }, rev) {
  // Model choice is scripted. Each tool, scope check and byte read is handled by the application.
  await click(b, '问 Pi')
  await b.locator('.file-grant').filter({ hasText: '仅 v2' }).waitFor()
  await click(b, '展开对话')
  await b.waitForURL(/\/pi(?:\?|$)/)
  await b.locator('.file-grant').filter({ hasText: '仅 v2' }).waitFor()
  const answer = (q, handler) => send(b, q, handler)
  const read = []
  const extract = (value) => {
    const row = JSON.parse(value)
    read.push({
      file: row.file,
      version: row.version,
      number: row.number,
      page: row.page,
      gate: row.text?.includes('北门集合')
        ? '北门集合'
        : row.text?.includes('东门集合')
          ? '东门集合'
          : undefined,
    })
    return row
  }
  const approve = async (label) => {
    const dlg = b.getByRole('dialog', { name: '允许 Pi 读取共享文件？' })
    await dlg.waitFor()
    assert.match(await dlg.innerText(), /protocol.orbit.test/)
    assert.match(await dlg.innerText(), label)
    await click(dlg, '授权并发送')
  }
  const answered = answer('请概括这份方案第二页的集合安排。', ({ call, results }) => {
    if (!results.length) return call('read_file', { file: pdf.id, page: 2 })
    const row = extract(results[0])
    return {
      text: row.text.includes('北门集合') ? '第二页要求上午 09:00 在北门集合。' : '未读取到安排。',
    }
  })
  const [first] = await Promise.all([answered, approve(/仅 v2/)])
  assert.equal(read[0].version, rev.version)
  assert.equal(read[0].gate, '北门集合')
  await first.locator('summary').click()
  await first
    .locator('.cite')
    .filter({ hasText: /v2 · 第 2 页/ })
    .click()
  await pdfPage(b, 2)
  assert.equal(await b.locator('.revision-button').innerText(), 'v2')
  await close(b)
  // Widen from a pinned version to one file, using @ and a human search, not a raw resource ID.
  const text = b.getByLabel('发消息')
  await text.focus()
  await b.keyboard.insertText('@')
  const add = b.getByRole('dialog', { name: '添加来源' })
  await add.locator('input').fill('活动方案')
  await add.locator('.pick-list button').filter({ hasText: '活动方案.pdf' }).first().click()
  await b.locator('.file-grant').filter({ hasText: '全部版本' }).waitFor()
  const summaryPromise = answer('请找到最新的活动方案，确认集合地点。', ({ call, results }) => {
    if (!results.length) return call('search_files', { query: '活动方案' })
    const item = JSON.parse(results[0]).items[0]
    if (results.length === 1) return call('read_file', { file: item.file, page: 2 })
    const row = extract(results[1])
    return { text: '当前是 ' + row.label + '，第 2 页写明「' + read.at(-1).gate + '」。' }
  })
  await Promise.all([
    summaryPromise,
    (async () => {
      const consent = b.getByRole('dialog', { name: '允许 Pi 读取共享文件？' })
      await consent.waitFor()
      await shot(b, 'pi-consent')
      await approve(/全部版本/)
    })(),
  ])
  assert.equal(read.at(-1).gate, '北门集合')
  const comparison = await answer('比较这两版的集合信息，给出原页。', ({ call, results }) => {
    if (!results.length) return call('read_file', { file: pdf.id, history: true })
    const history = JSON.parse(results[0]).items
    if (results.length <= 2)
      return call('read_file', { file: pdf.id, version: history[results.length - 1].version, page: 2 })
    const v2 = extract(results[1]),
      v1 = extract(results[2])
    return {
      text:
        '- ' +
        v1.label +
        ' 第 2 页写的是「' +
        read.at(-1).gate +
        '」。\n- ' +
        v2.label +
        ' 第 2 页改为「' +
        read.at(-2).gate +
        '」。',
    }
  })
  assert.deepEqual(
    read.slice(-2).map((r) => [r.version, r.page, r.gate]),
    [
      [rev.version, 2, '北门集合'],
      [pdf.version, 2, '东门集合'],
    ],
  )
  await comparison.locator('summary').click()
  await shot(b, 'pi-compare')
  await comparison
    .locator('.cite')
    .filter({ hasText: /v1 · 第 2 页/ })
    .click()
  await pdfPage(b, 2)
  assert.equal(await b.locator('.revision-button').innerText(), 'v1')
  await shot(b, 'pi-evidence-v1')
  await close(b)
  const { rows } = await f.db.query(
    "SELECT data->'sources' AS sources FROM chat_messages WHERE role='assistant' ORDER BY id DESC LIMIT 1",
  )
  assert.deepEqual(
    rows[0].sources
      .filter((s) => s.kind === 'file')
      .map((s) => s.file.version)
      .sort(),
    [rev.version, pdf.version].sort(),
  )
  summary.modelReads = read
  await b.locator('.file-grant').click()
  let toolNames, isolation
  await answer('目前可访问什么？', ({ tools, messages }) => {
    toolNames = tools.map((t) => t.function.name)
    isolation = !JSON.stringify(messages).includes('北门集合')
    return { text: '未授权读取共享文件。' }
  })
  assert.ok(!toolNames.includes('read_file') && isolation)
  passed(
    'Pi preview pinned v2, @ search and scope expansion, two unprompted reads under one grant, both real PDF pages and clickable source v1, removal excludes history',
  )
}

async function resilience({ a, b, f, pdf, project, base, library, getFile, account }, restored) {
  await navigate(a, '共享文件')
  await navigate(b, '共享文件')
  await a.route(
    '**/files/upload?*',
    async (route) => {
      const response = await route.fetch()
      assert.equal(response.status(), 200)
      await route.abort('failed')
    },
    { times: 1 },
  )
  const file = noteFile('返工说明.md', '返回清单')
  await attach(a, file)
  await uploadTray(a)
    .getByText(/连接中断/)
    .waitFor()
  await shot(a, 'retry')
  await uploadTray(a).getByRole('button', { name: '重试' }).click()
  await completed(a)
  assert.equal((await library()).entries.filter((e) => e.name === file.name).length, 1)
  // A conflict triggers an asynchronous listing refresh. Cancelling while it
  // is in flight must not bring the conflict actions back when it completes.
  const listing = f.address + base + '/files'
  const conflict = Promise.withResolvers()
  const refreshing = a.waitForRequest(listing)
  await a.route(
    listing,
    async (route) => {
      await conflict.promise
      await route.continue()
    },
    { times: 1 },
  )
  await attach(a, file)
  await refreshing
  await click(a, '取消上传')
  await uploadTray(a).getByText('已取消').waitFor()
  const refreshed = a.waitForResponse(listing)
  conflict.resolve()
  await (await refreshed).finished()
  await a.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
  assert.ok(await uploadTray(a).getByText('已取消').isVisible())
  assert.equal(await button(a, '更新版本').count(), 0)
  await click(a, '关闭上传记录')
  await attach(a, file)
  await click(a, '保留两份')
  await completed(a)
  await click(a, '选择 · 返工说明.md')
  await click(a, '选择 · 返工说明 (2).md')
  await click(a, '移动所选')
  await pick(a, '设计素材')
  await click(a, '移动到这里')
  await button(b, '预览 · 返工说明 (2).md').waitFor({ state: 'hidden' })
  const host = await getFile('设计素材')
  await b.context().setOffline(true)
  await attach(a, noteFile('重连清单.md'))
  await completed(a)
  await b.context().setOffline(false)
  await button(b, '预览 · 重连清单.md').waitFor({ timeout: 15000 })
  assert.equal((await getFile(file.name)).parent, host.id)
  await a.route(
    '**/files/upload?*',
    async (route) => {
      await new Promise((r) => setTimeout(r, 700))
      await route.abort().catch(() => {})
    },
    { times: 1 },
  )
  await attach(a, noteFile('取消的文件.md', '不会提交'))
  await click(a, '取消上传')
  await uploadTray(a).getByText('已取消').waitFor()
  await click(a, '关闭上传记录')
  assert.ok(!(await getFile('取消的文件.md')))
  passed('Response lost after commit retries once, keep both, batch move, cancel, reconnect catches up')
  // Drop an external file and move the item onto a folder using the native browser data transfer.
  const payload = await a.evaluateHandle(() => {
    const dt = new DataTransfer()
    dt.items.add(new File(['活动手册'], '拖入资料.txt', { type: 'text/plain' }))
    return dt
  })
  await a.locator('.file-scroll').dispatchEvent('dragover', { dataTransfer: payload })
  await a.locator('.file-scroll').dispatchEvent('drop', { dataTransfer: payload })
  await completed(a)
  await button(a, '预览 · 拖入资料.txt').dragTo(button(a, '打开文件夹 · 设计素材'))
  await button(a, '预览 · 拖入资料.txt').waitFor({ state: 'hidden' })
  assert.equal((await getFile('拖入资料.txt')).parent, host.id)
  // Replaying after a reload: the server committed the upload, but the client never received the response.
  let committed
  const ready = new Promise((resolve) => (committed = resolve))
  await a.route(
    '**/files/upload?*',
    async (route) => {
      const result = await route.fetch()
      assert.equal(result.status(), 200)
      committed()
      await new Promise((r) => setTimeout(r, 1000))
      await route.abort().catch(() => {})
    },
    { times: 1 },
  )
  const queued = noteFile('刷新续传.md')
  await attach(a, queued)
  await ready
  // The journal can be ready before the server has supplied its upload limit.
  const metadata = Promise.withResolvers()
  const hold = async (route) => {
    await metadata.promise
    await route.continue().catch(() => {})
  }
  await a.route(listing, hold)
  const replay = a.waitForResponse((r) => r.url().includes('/files/upload?') && r.status() === 200)
  try {
    await a.reload()
    await uploadTray(a).getByText('等待上传', { exact: true }).waitFor()
  } finally {
    metadata.resolve()
    await a.unroute(listing, hold)
  }
  await replay
  assert.equal((await library()).entries.filter((e) => e.name === queued.name).length, 1)
  await button(a, '预览 · ' + queued.name).waitFor()
  await completed(a)
  passed(
    'External drag-and-drop, drag to folder, refresh replays pending operation without creating another file',
  )
  await f.db.query("UPDATE ai_settings SET mode='off'")
  await b.reload()
  await click(b, '打开文件夹 · 交付成果')
  await click(b, '预览 · ' + restored.name)
  await pdfPage(b, 1)
  await b.getByRole('button', { name: '版本与详情' }).click()
  assert.equal(await button(b, '问 Pi').count(), 0)
  const before = await f.db.query(
    `SELECT f.id,f.current_version AS "versionId", v.number, v.bytes::int, v.restored_from AS "restoredFrom",
 (SELECT COUNT(*)::int FROM file_versions x WHERE x.file=f.id) AS revisions,
 (SELECT COUNT(DISTINCT storage)::int FROM file_versions x WHERE x.file=f.id) AS stored,
 (SELECT min(accepted_version) FROM task_files l WHERE l.file=f.id) AS "acceptedVersion"
 FROM project_files f JOIN file_versions v ON v.id=f.current_version WHERE f.id=$1`,
    [pdf.id],
  )
  summary.database = before.rows[0]
  assert.deepEqual(before.rows[0], {
    id: pdf.id,
    versionId: restored.version,
    number: 3,
    bytes: firstPlan.buffer.length,
    restoredFrom: pdf.version,
    revisions: 3,
    stored: 2,
    acceptedVersion: pdf.version,
  })
  await Promise.all([a.close(), b.close()])
  await f.restart()
  const reconnect = await account(false)
  await reconnect.goto(f.address + '/#/' + project + '/files?file=' + pdf.id + '&page=2')
  await pdfPage(reconnect, 2)
  await shot(reconnect, 'restart')
  const downloading = reconnect.waitForEvent('download')
  await click(reconnect, '下载此版本')
  const data = await downloading
  assert.equal(data.suggestedFilename(), restored.name)
  const copy = await readFile(await data.path())
  summary.download = { sourceSHA256: checksum(firstPlan.buffer), afterRestartSHA256: checksum(copy) }
  assert.equal(checksum(copy), checksum(firstPlan.buffer))
  passed(
    'Pi off, application and database restart, real browser download matches original bytes and retains v1 acceptance after restore',
  )
}

try {
  await projectFlow(run)
  await writeFile(root + '/results.json', JSON.stringify(summary, null, 2) + '\n')
} finally {
  await rm(testDir, { recursive: true, force: true })
}
