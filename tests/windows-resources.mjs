import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID as key, randomBytes } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'
import { login } from './pi-session.mjs'
import { openDocument } from './open-document.mjs'
import { readDoc } from './read-doc.mjs'
import {
  button,
  launchDesktop,
  network,
  openProjectView,
  resumeProject,
  signIn,
  waitUntil,
} from './windows-session.mjs'

process.env.PI_MODE = 'off'
const { fixture } = await import('./fixture.mjs')
test(
  'Windows offline file copies, range resume, durable uploads, document attachments and logout',
  { skip: process.platform !== 'win32', timeout: 160000 },
  async (t) => {
    const dir = await mkdtemp(join(tmpdir(), 'orbit-desktop-files-'))
    process.env.ORBIT_UPLOADS = join(dir, 'storage')
    const profile = join(dir, 'profile')
    const f = await fixture()
    const gate = await network(f)
    const errors = []
    let d, client
    const sync = () => d.getByTestId('sync-status')
    const click = (name) => button(d, name).click()
    const menu = async (name, action) => {
      await click('更多操作 · ' + name)
      await click(action)
    }
    const main = (name) => button(d, '预览 · ' + name)
    const ready = (name) => main(name).getByText('离线可用', { exact: false }).waitFor()
    const offline = () =>
      waitUntil(async () => (await sync().getAttribute('aria-label'))?.includes('离线'), 'offline')
    async function connect() {
      gate.restore()
      await sync().click()
      await click('重新连接')
      await d.keyboard.press('Escape')
      await waitUntil(async () => !(await sync().getAttribute('aria-label'))?.includes('离线'), 'online')
    }
    async function start() {
      client = await launchDesktop(gate.origin, profile, errors)
      d = client.page
      const session = await d.context().browser().newBrowserCDPSession()
      await session.send('Browser.setDownloadBehavior', {
        behavior: 'allow',
        downloadPath: dir,
        eventsEnabled: true,
      })
    }
    async function stop() {
      await client.stop()
      client = undefined
      await delay(350)
    }
    t.after(async () => {
      try {
        if (client) {
          if (!d.isClosed()) {
            console.log(
              (
                await d
                  .locator('body')
                  .innerText()
                  .catch(() => '-')
              ).slice(-330),
            )
          }
          await stop()
        }
      } finally {
        if (errors.length) console.log('UI errors', errors.slice(0, 5))
        gate.close()
        await f.cleanup()
        await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 })
      }
    })
    const owner = { name: 'resource_owner', password: key() },
      editor = { name: 'local_editor', password: key() }
    const a = await login(f, owner, 'register')
    const b = await login(f, editor, 'register')
    const p = (await a('/projects', { name: '设计资料' })).id
    const root = '/projects/' + p
    const files = root + '/files'
    await b('/projects/join', { code: (await a(root + '/invites', {})).code })
    async function upload(name, bytes, options = {}) {
      const data = new FormData()
      data.append('file', new Blob([bytes]), name)
      const response = await fetch(
        f.address + '/api' + files + '/upload?' + new URLSearchParams({ key: key(), ...options }),
        { method: 'POST', headers: { cookie: a.cookie, origin: f.address, 'x-orbit': '1' }, body: data },
      )
      assert.equal(response.status, 200)
      return response.json()
    }
    const archive = '调研数据 样本.tar.gz'
    const book = '说明文档.md'
    const empty = '空白占位'
    const script = '组件示例.html'
    const bytes = randomBytes(9 * 1024 * 1024 + 479)
    const first = await upload(archive, bytes)
    const text = await upload(book, Buffer.from('# 校订记录\n\n第一版离线阅读'))
    await upload(empty, Buffer.alloc(0))
    await upload(script, Buffer.from('<html><h1>未授权预览</h1></html>'))

    await start()
    await signIn(d, editor)
    await openProjectView(d, p, 'doc')
    await d.locator('article .cm-content').waitFor()
    await d.locator('.sync.success').first().waitFor()
    await click('共享文件')
    for (const name of [book, empty, script]) {
      await menu(name, '保留离线副本')
      await ready(name)
    }
    const firstRanges = []
    await d.route('**/files/' + first.id + '/content*', async (route) => {
      const range = route.request().headers().range
      firstRanges.push(range)
      if (range?.startsWith('bytes=4194304-')) gate.cut()
      await route.continue()
    })
    // Lose connectivity after queuing the first chunk but before the durable
    // transaction completes. Reconnect in the same view, without reloading it.
    await d.evaluate((id) => {
      const put = IDBObjectStore.prototype.put
      IDBObjectStore.prototype.put = function (...args) {
        const request = put.apply(this, args)
        if (this.name === 'pins' && args[0]?.file === id && args[0]?.done === 4194304) {
          IDBObjectStore.prototype.put = put
          window.dispatchEvent(new Event('offline'))
        }
        return request
      }
    }, first.id)
    await menu(archive, '保留离线副本')
    await offline()
    await d.evaluate(() => window.dispatchEvent(new Event('online')))
    await waitUntil(() => firstRanges.length >= 2, 'resume after committing the first chunk')
    await offline()
    assert.deepEqual(firstRanges.slice(0, 2), ['bytes=0-4194303', 'bytes=4194304-8388607'])
    const bar = () => d.getByRole('progressbar', { name: '离线下载进度 · ' + archive })
    await waitUntil(async () => (await bar().getAttribute('value')) === '44', 'committed progress')
    await stop()
    await start()
    await offline()
    await resumeProject(d, p, 'files')
    await waitUntil(async () => (await bar().getAttribute('value')) === '44', 'restored progress')
    await d.keyboard.press('Control+k')
    const localQuery = d.getByRole('combobox', { name: '搜索与命令' })
    await localQuery.fill(book)
    await d.getByRole('option').filter({ hasText: book }).first().waitFor()
    await localQuery.press('Enter')
    await d.getByText('第一版离线阅读', { exact: true }).waitFor()
    await click('关闭预览')
    await main(script).click()
    await d.getByText('此类型不支持在线预览').waitFor()
    assert.equal(await d.getByText('未授权预览').count(), 0)
    await click('关闭预览')
    console.log('Offline text reading and attachment-only policy validated after restart')
    const offlineName = '离线提交 工程图.工程文件'
    const pending = randomBytes(78011)
    await d
      .getByLabel('上传共享文件')
      .setInputFiles({ name: offlineName, mimeType: 'application/octet-stream', buffer: pending })
    await d.getByText('待联网上传 · 1 项').waitFor()

    // Paste into a local edit without reading or replacing the system clipboard.
    const attachment = { name: '离线附件.txt', text: '重启后可读的附件内容' }
    await openDocument(d)
    const content = d.locator('article .cm-content')
    await content.click()
    await d.keyboard.insertText('甲乙')
    await d.getByText('已存本机 · 待同步', { exact: true }).first().waitFor()
    await content.press('ArrowLeft')
    await content.evaluate((el, { name, text }) => {
      const clipboardData = new DataTransfer()
      clipboardData.items.add(new File([text], name, { type: 'text/plain' }))
      el.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }))
    }, attachment)
    await d.getByText('待联网上传 · 2 项').waitFor()
    assert.equal(await readDoc(d), '甲乙')
    await click('共享文件')
    await main(book).waitFor()
    await stop()

    await start()
    await offline()
    await resumeProject(d, p, 'files')
    await d.getByText('待联网上传 · 2 项').waitFor()
    const ranges = []
    d.on('request', (request) => {
      if (request.url().includes(files + '/' + first.id + '/content'))
        ranges.push(request.headers().range)
    })
    await connect()
    await ready(archive)
    assert.ok(ranges.includes('bytes=4194304-8388607'), JSON.stringify(ranges))
    assert.ok(!ranges.includes('bytes=0-4194303'), 'should not fetch saved bytes again')
    await main(offlineName).waitFor()
    const list = (await a(files)).entries.filter((e) => e.name === offlineName)
    assert.equal(list.length, 1)
    const actual = await fetch(f.address + '/api' + files + '/' + list[0].id + '/content', {
      headers: { cookie: a.cookie },
    })
    assert.deepEqual(Buffer.from(await actual.arrayBuffer()), pending)
    await main(attachment.name).waitFor()
    await waitUntil(
      async () => (await sync().getAttribute('aria-label'))?.includes('已同步'),
      'offline edits and both uploads acknowledged',
    )

    // Close after the file arrived but before the originating document was reopened.
    await stop()
    await start()
    await resumeProject(d, p, 'files')
    const checkAttachment = async () => {
      await openDocument(d)
      const link = d.locator('article .cm-content .md-file[data-status="ready"]')
      await link.getByText(attachment.name, { exact: true }).waitFor()
      const rows = (await a(files)).entries.filter((e) => e.name.startsWith('离线附件'))
      assert.equal(rows.length, 1)
      await click('源码模式')
      assert.equal(await readDoc(d), `甲 [${attachment.name}](#/${p}/files?file=${rows[0].id}) 乙`)
      await click('返回正文')
    }
    await checkAttachment()
    await d.locator('.sync.success').first().waitFor()
    await click('共享文件')
    await upload(book, Buffer.from('更新后保留的第二版'), {
      mode: 'update',
      target: text.id,
      base: text.version,
    })
    await main(book).locator('.file-sub').filter({ hasText: 'v2' }).waitFor()
    await ready(book)
    gate.cut()
    await d.evaluate(() => window.dispatchEvent(new Event('offline')))
    await offline()
    await stop()
    await start()
    await offline()
    await resumeProject(d, p, 'files')
    await main(book).click()
    await d.getByText('更新后保留的第二版', { exact: true }).waitFor()
    await click('关闭预览')
    for (const [name, value] of [
      [archive, bytes],
      [empty, Buffer.alloc(0)],
    ]) {
      const received = d.waitForEvent('download')
      await menu(name, '下载')
      const download = await received
      assert.equal(download.suggestedFilename(), name)
      assert.equal(await download.failure(), null)
      assert.ok((await readFile(join(dir, name))).equals(value), 'download bytes ' + name)
    }
    console.log(
      'Ranged resume, zero-byte and arbitrary files, cross-version refresh, offline upload and original names validated',
    )
    await menu(archive, '移除离线副本')
    await main(archive).getByText('仅云端', { exact: false }).waitFor()
    await click('账号菜单')
    await click('退出登录')
    await click('仍然退出')
    await d.getByLabel('用户名', { exact: true }).waitFor()
    await delay(650)
    await stop()
    await start()
    await d.getByLabel('用户名', { exact: true }).waitFor()
    const remaining = await d.evaluate(async () => {
      const db = await new Promise((resolve) => {
        const r = indexedDB.open('orbit-desktop')
        r.onsuccess = () => resolve(r.result)
      })
      return Promise.all(
        [...db.objectStoreNames].map(
          (name) =>
            new Promise((resolve) => {
              const r = db.transaction(name).objectStore(name).count()
              r.onsuccess = () => resolve(r.result)
            }),
        ),
      )
    })
    assert.ok(
      remaining.every((n) => n === 0),
      'all local project data removed on explicit logout: ' + remaining,
    )
    gate.restore()
    await d.reload()
    await d.getByLabel('用户名', { exact: true }).waitFor()
    await signIn(d, owner)
    await openProjectView(d, p, 'files')
    await main(book).waitFor()
    assert.equal(await main(book).getByText('离线可用', { exact: false }).count(), 0)
    await checkAttachment()
    await d.locator('article .cm-content .md-file').click()
    await d
      .getByRole('dialog', { name: '文件预览' })
      .getByText(attachment.text, { exact: true })
      .waitFor()
    assert.deepEqual(errors, [])
  },
)
