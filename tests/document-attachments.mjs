import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDocument } from './open-document.mjs'
import { readDoc } from './read-doc.mjs'
import { settingsSection } from './select.mjs'

delete process.env.ORBIT_FILE_MB
delete process.env.ORBIT_PROJECT_MB
const { button, click, projectFlow } = await import('./pi-workspace.mjs')
const smoke = process.argv.includes('--smoke')

const file = (name) => ({ name, mimeType: 'text/plain', buffer: Buffer.from('正文 ' + name) })
const editor = (page) => page.locator('article .cm-content')
const links = (page) => editor(page).locator('.md-file')
const reference = (page, id) => editor(page).locator('.md-file[data-file="' + id + '"]')

async function uploadLimit(page) {
  await click(page, '项目设置')
  await settingsSection(page, '存储与日志')
  const dialog = page.getByRole('dialog', { name: '调整单文件上限' })
  const field = dialog.getByRole('spinbutton', { name: '单文件上限（MB）' })
  const save = async (preset, value, label) => {
    await click(dialog, preset)
    assert.equal(await field.inputValue(), String(value ?? 512))
    const [res] = await Promise.all([page.waitForResponse('**/upload-limit'), click(dialog, '保存更改')])
    assert.equal(res.status(), 200)
    assert.deepEqual(await res.json(), { uploadLimitMiB: value })
    await dialog.waitFor({ state: 'hidden' })
    await button(page, label).waitFor()
  }
  await click(page, '单文件上限 512 MB')
  assert.equal(await field.inputValue(), '512')
  assert.ok(await button(dialog, '保存更改').isDisabled())
  if (!smoke) {
    for (const invalid of ['', '0', '1.5', '5121']) {
      await field.fill(invalid)
      await dialog.getByRole('alert').waitFor()
      assert.equal(await field.getAttribute('aria-invalid'), 'true')
      assert.ok(await button(dialog, '保存更改').isDisabled())
    }
  }
  await save('项目上限 5 GB', 5120, '单文件上限 5 GB')
  await click(page, '单文件上限 5 GB')
  assert.equal(await field.inputValue(), '5120')
  await save('默认值 512 MB', null, '单文件上限 512 MB')
  console.log('PASS project upload limit, project quota preset and reset to 512 MB')
  if (smoke) return

  const viewport = page.viewportSize()
  const language = async (value) => {
    await page.locator('.display-options:visible > button').first().click()
    await page.locator('.display-pop select').selectOption(value)
    await page.keyboard.press('Escape')
  }
  await language('en')
  await page.setViewportSize({ width: 320, height: 640 })
  await click(page, 'File size limit 512 MB')
  const mobile = page.getByRole('dialog', { name: 'Change file size limit' })
  await mobile.getByRole('spinbutton', { name: 'File size limit (MB)' }).fill('5121')
  await mobile.getByText('Enter a whole number from 1 to 5120').waitFor()
  assert.ok(await mobile.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
  await click(mobile, 'Project quota 5 GB')
  assert.ok(await button(mobile, 'Save changes').isEnabled())
  await click(mobile, 'Cancel')
  await page.setViewportSize(viewport)
  await language('system')
  await button(page, '单文件上限 512 MB').waitFor()
  console.log('PASS invalid limits, English dialog and cancellation at 320px')
}

// Dispatch a browser paste event without reading or replacing the system clipboard.
async function paste(page, text, image = false) {
  await editor(page).focus()
  await editor(page).evaluate(
    async (el, { text, image }) => {
      const clipboardData = new DataTransfer()
      clipboardData.setData('text/plain', text)
      if (image) {
        const canvas = document.createElement('canvas')
        canvas.width = canvas.height = 8
        canvas.getContext('2d').fillRect(0, 0, 4, 4)
        const png = await new Promise((resolve) => canvas.toBlob(resolve))
        clipboardData.items.add(new File([png], 'image.png', { type: 'image/png' }))
      }
      el.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }))
    },
    { text, image },
  )
}

async function run({ a, f, base, project, joinProject, post, urls }) {
  const files = f.address + base + '/files'
  const upload = files + '/upload**'
  const library = async () => (await (await a.request.get(files)).json()).entries
  const choose = async (items, trigger = () => click(a, '上传文档附件')) => {
    const [opening] = await Promise.all([a.waitForEvent('filechooser'), trigger()])
    await opening.setFiles(items)
  }
  const attach = async (name, trigger) => {
    const [response] = await Promise.all([a.waitForResponse(upload), trigger()])
    assert.equal(response.status(), 200)
    const { id, conflict } = await response.json()
    assert.equal(conflict, false)
    const ref = reference(a, id)
    await ref.getByText(name, { exact: true }).waitFor()
    assert.equal(await ref.getAttribute('data-status'), 'ready')
    assert.equal(await ref.getAttribute('data-version'), null)
    const entry = (await library()).find((row) => row.id === id)
    assert.equal(entry.name, name)
    assert.equal(entry.parent, null)
    return entry
  }

  await uploadLimit(a)
  await openDocument(a)
  await editor(a).press('Control+End')
  await a.keyboard.press('Enter')
  await paste(a, '附件说明!')
  assert.match(await readDoc(a), /附件说明!$/)
  assert.equal((await library()).length, 0)
  const image = await attach('image.png', () => paste(a, '图片剪贴板后备文字', true))
  assert.equal(image.mime, 'image/png')
  const duplicate = await attach('image (2).png', () => paste(a, '图片剪贴板后备文字', true))
  assert.notEqual(duplicate.id, image.id)
  const note = file('记录[1]_初稿.txt')
  const doc = await attach(note.name, () => choose(note))
  assert.deepEqual(await (await a.request.get(files + '/' + doc.id + '/content')).body(), note.buffer)
  await click(a, '源码模式')
  const source = await readDoc(a)
  assert.ok(source.includes('附件说明! [image.png](#/' + project + '/files?file=' + image.id + ')'))
  assert.ok(source.includes('[记录\\[1\\]\\_初稿.txt](#/' + project + '/files?file=' + doc.id + ')'))
  assert.doesNotMatch(source, /图片剪贴板后备文字|data:image/)
  await click(a, '返回正文')
  await reference(a, doc.id).click()
  const preview = a.getByRole('dialog', { name: '文件预览' })
  await preview.getByRole('heading', { name: note.name, exact: true }).waitFor()
  await click(preview, '关闭预览')
  await preview.waitFor({ state: 'hidden' })
  await editor(a).press('Control+z')
  await reference(a, doc.id).waitFor({ state: 'detached' })
  assert.equal(await links(a).count(), 2)
  assert.deepEqual(
    (await library()).map((row) => row.name),
    ['image.png', 'image (2).png', note.name],
  )
  console.log('PASS text paste, PNG paste, duplicate names, toolbar upload, live references and undo')
  if (smoke) return

  const tray = a.locator('.file-transfers')
  const done = (name) =>
    tray.locator('article').filter({ hasText: name }).getByRole('img', { name: '已上传' })
  // Hold a real multipart request until another transfer or an editor change completes.
  async function delayUpload(name, start, during) {
    const gate = Promise.withResolvers()
    const matches = (req) =>
      req.url().startsWith(files + '/upload?') &&
      req.postDataBuffer()?.includes('filename="' + name + '"')
    let delayed
    const intercept = async (route) => {
      if (!matches(route.request())) return route.continue()
      delayed = gate.promise.then(() => route.continue())
      await delayed
    }
    await a.route(upload, intercept)
    try {
      await Promise.all([a.waitForRequest(matches), start()])
      await tray.getByRole('progressbar', { name: '上传进度 · ' + name }).waitFor()
      await during()
    } finally {
      gate.resolve()
      await delayed
      await a.unroute(upload, intercept)
    }
    assert.ok(delayed, 'Expected to hold ' + name)
  }
  const pair = [file('first.txt'), file('second.txt')]
  await click(a, '更多')
  await delayUpload(
    'first.txt',
    () => choose(pair, () => click(a, '上传附件')),
    async () => {
      await done('second.txt').waitFor()
      assert.equal(await links(a).count(), 2)
    },
  )
  await links(a).getByText('first.txt', { exact: true }).waitFor()
  assert.deepEqual(await links(a).locator('span:first-child').allTextContents(), [
    'image.png',
    'image (2).png',
    'first.txt',
    'second.txt',
  ])
  await editor(a).press('Control+z')
  await links(a).getByText('first.txt', { exact: true }).waitFor({ state: 'detached' })
  assert.equal(await links(a).count(), 2)
  console.log('PASS More menu, out-of-order uploads in selection order and one-step batch undo')

  // Lose the first acknowledgement after the server committed the upload.
  let committed
  await a.route(
    upload,
    async (route) => {
      const response = await route.fetch()
      committed = (await response.json()).id
      await route.fulfill({ status: 503, json: { message: '临时中断' } })
    },
    { times: 1 },
  )
  await editor(a).press('Control+End')
  await a.keyboard.press('Enter')
  // Arm Playwright's file chooser interception before typing the command.
  await choose(file('retry.txt'), async () => {
    await a.keyboard.insertText('/上传附件')
    await a.getByRole('option', { name: '上传附件', exact: true }).waitFor()
    await a.keyboard.press('Enter')
  })
  await button(tray, '重试').waitFor()
  assert.equal(await links(a).count(), 2)
  const retried = await attach('retry.txt', () => click(tray, '重试'))
  assert.equal(retried.id, committed)
  assert.equal((await library()).filter((row) => row.name.startsWith('retry')).length, 1)
  assert.doesNotMatch(await readDoc(a), /\/上传附件/)
  console.log('PASS slash command and retry after a lost response without a duplicate file')

  // The pointer and keyboard caret are on different lines.
  await editor(a).press('Control+End')
  await a.keyboard.press('Enter')
  await a.keyboard.insertText('拖放位置')
  await editor(a).press('Control+Home')
  const target = editor(a).locator('.cm-line').filter({ hasText: '拖放位置' })
  const dropped = await attach('drop.txt', () =>
    target.evaluate((line) => {
      const dataTransfer = new DataTransfer()
      dataTransfer.items.add(new File(['drag payload'], 'drop.txt', { type: 'text/plain' }))
      const { right, top, height } = line.getBoundingClientRect()
      for (const type of ['dragover', 'drop']) {
        const event = new DragEvent(type, {
          bubbles: true,
          cancelable: true,
          clientX: right - 5,
          clientY: top + height / 2,
          dataTransfer,
        })
        if (line.dispatchEvent(event)) throw Error('Unhandled file ' + type)
      }
    }),
  )
  assert.equal(await target.locator('.md-file').getAttribute('data-file'), String(dropped.id))
  assert.doesNotMatch(await readDoc(a), /drag payload/)
  console.log('PASS file drop uses the pointer position without pasting file contents')

  const b = await joinProject()
  await openDocument(b)
  await reference(b, retried.id).waitFor()
  const name = '另一份文档'
  const second = await post('/resources', { kind: 'doc', name, key: randomUUID() })
  await delayUpload(
    'later.txt',
    () => choose(file('later.txt')),
    async () => {
      await openDocument(a, name)
      await urls.wait(a, '/' + project + '/doc/' + second.id)
      await editor(a).focus()
      await a.keyboard.insertText('仅第二份文档')
    },
  )
  await done('later.txt').waitFor()
  assert.equal(await links(a).count(), 0)
  const later = (await library()).find((row) => row.name === 'later.txt')
  await openDocument(a)
  await reference(a, later.id).waitFor()
  await reference(b, later.id).waitFor()
  console.log('PASS completed uploads stay with the original document on both clients')

  await editor(a).press('Control+End')
  await delayUpload(
    'replay.txt',
    () => choose(file('replay.txt')),
    async () => {
      await openDocument(a, name)
      await editor(a).getByText('仅第二份文档').waitFor()
    },
  )
  await done('replay.txt').waitFor()
  assert.equal(await links(a).count(), 0)
  const replay = (await library()).find((row) => row.name === 'replay.txt')
  // Both tabs restore the same pending receipt while its target is still closed.
  const [twin] = await Promise.all([
    a.waitForEvent('popup'),
    a.evaluate(() => {
      window.open(location.href)
    }),
  ])
  twin.setDefaultTimeout(8000)
  const errors = []
  twin.on('pageerror', (error) => errors.push(error.message))
  await a.reload()
  for (const tab of [a, twin]) {
    await editor(tab).getByText('仅第二份文档').waitFor()
    assert.equal(await links(tab).count(), 0)
  }
  await Promise.all([openDocument(a), openDocument(twin)])
  for (const tab of [a, twin, b]) await reference(tab, replay.id).waitFor()
  await twin.reload()
  await reference(twin, replay.id).waitFor()
  for (const tab of [a, twin, b]) {
    assert.equal(await reference(tab, later.id).count(), 1)
    assert.equal(await reference(tab, replay.id).count(), 1)
  }
  assert.equal((await library()).filter((row) => row.name.startsWith('replay')).length, 1)
  await twin.close()
  assert.deepEqual(errors, [])
  await openDocument(b, name)
  await editor(b).getByText('仅第二份文档').waitFor()
  assert.equal(await links(b).count(), 0)
  console.log('PASS one link in the original document after reload, two-tab replay and peer sync')

  await openDocument(a, name)
  await editor(a).getByText('仅第二份文档').waitFor()
  await editor(a).press('Control+End')
  await delayUpload(
    'deleted-anchor.txt',
    () => choose(file('deleted-anchor.txt')),
    async () => {
      await editor(b).press('Control+End')
      await b.keyboard.press('Backspace')
      await editor(a).getByText('仅第二份文档').waitFor({ state: 'hidden' })
      assert.match(await readDoc(a), /仅第二份文$/)
    },
  )
  await a.getByText('插入位置已删除，附件已保存到共享文件').waitFor()
  assert.equal(await links(a).count(), 0)
  assert.ok((await library()).some((row) => row.name === 'deleted-anchor.txt'))
  console.log(
    'PASS concurrent deletion of the insertion point preserves the file without moving the link',
  )
}

const uploads = await mkdtemp(join(tmpdir(), 'orbit-doc-attachments-'))
process.env.ORBIT_UPLOADS = uploads
try {
  await projectFlow(run, { seedModel: false })
} finally {
  await rm(uploads, { recursive: true, force: true })
}
