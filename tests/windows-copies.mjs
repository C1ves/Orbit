import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { login } from './pi-session.mjs'
import { readDoc } from './read-doc.mjs'
import { openDocument } from './open-document.mjs'
import {
  button,
  launchDesktop,
  network,
  projectDirectory,
  resumeProject,
  signIn,
  waitUntil,
} from './windows-session.mjs'

process.env.PI_MODE = 'off'
const { fixture } = await import('./fixture.mjs')
test(
  'Windows prepares and removes projects independently, protects drafts and opens cached tasks',
  { skip: process.platform !== 'win32', timeout: 180000 },
  async (t) => {
    const dir = await mkdtemp(join(tmpdir(), 'orbit-copies-'))
    process.env.ORBIT_UPLOADS = join(dir, 'files')
    const f = await fixture()
    const gate = await network(f)
    let client, page
    const errors = []
    async function start() {
      client = await launchDesktop(gate.origin, join(dir, 'profile'), errors)
      page = client.page
    }
    async function stop() {
      await client.stop()
      client = undefined
      await delay(250)
    }
    t.after(async () => {
      try {
        if (client) {
          if (!t.passed)
            console.log(
              (
                await page
                  .locator('body')
                  .innerText({ timeout: 1500 })
                  .catch(() => '')
              ).slice(0, 600),
              errors,
            )
          await stop()
        }
      } finally {
        gate.close()
        await f.cleanup()
        await rm(dir, { recursive: true, force: true, maxRetries: 12, retryDelay: 200 })
      }
    })
    const owner = { name: 'local_planner', password: randomUUID() }
    const a = await login(f, owner, 'register')
    const first = (await a('/projects', { name: '调研手册' })).id
    const second = (await a('/projects', { name: '技术参考' })).id
    const third = (await a('/projects', { name: '尚未下载' })).id
    const url = '/projects/' + first
    await a(url + '/tasks', { title: '交接计划', description: '确认物料清单', key: randomUUID() })
    const projects = () => projectDirectory(page)
    const click = (name) => button(page, name).click()
    const manage = (id) => button(page, '管理本机副本，项目 #' + id)
    const entry = (id) =>
      page
        .locator('.project-card')
        .filter({ has: manage(id) })
        .locator('button.entry')
    const ready = () => page.getByText('看板、文档和白板已缓存', { exact: true }).waitFor()
    const close = async () => {
      await page.keyboard.press('Escape')
      await page.locator('.project-copy-dialog').waitFor({ state: 'hidden' })
    }
    async function prepare(id) {
      await manage(id).click()
      await click('准备离线使用')
      await ready()
      const counts = await page.locator('.copy-data dd').first().innerText()
      const rooms = (await a('/projects/' + id + '/board')).resources.length
      assert.equal(counts, rooms + ' / ' + rooms)
      await close()
    }
    const status = (label) =>
      waitUntil(
        async () => (await page.getByTestId('sync-status').getAttribute('aria-label'))?.includes(label),
        'sync ' + label,
      )
    const remove = async (id) => {
      await manage(id).click()
      await ready()
      await click('移除本机副本')
      await click('移除副本')
      await page.locator('.project-copy-dialog').waitFor({ state: 'hidden' })
    }
    await start()
    await signIn(page, owner)
    await projects()
    // The desktop sync control takes one extra spot on the global bar.
    // Include the edges at which a scrollbar used to displace the last button.
    const metrics = await page.context().newCDPSession(page)
    const previous = await page.evaluate(() => {
      const el = document.documentElement
      const scale = el.style.fontSize
      el.style.fontSize = '125%'
      return scale
    })
    try {
      for (const width of [320, 352, 380, 449, 450, 540, 680, 960]) {
        await metrics.send('Emulation.setDeviceMetricsOverride', {
          width,
          height: 700,
          deviceScaleFactor: 1,
          mobile: false,
        })
        const overflow = await page.locator('.home-bar').evaluate(async (el) => {
          await document.fonts.ready
          await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          return el.scrollWidth - el.clientWidth
        })
        assert.ok(overflow <= 1, 'desktop home bar at ' + width + 'px')
      }
    } finally {
      await metrics.send('Emulation.clearDeviceMetricsOverride')
      await page.evaluate((value) => {
        document.documentElement.style.fontSize = value
      }, previous)
      await metrics.detach()
    }
    await prepare(first)
    await prepare(second)
    await remove(second)
    await prepare(second)
    gate.cut()
    await stop()
    await start()
    await projects()
    await status('离线')
    assert.ok(await entry(third).isDisabled())
    await remove(second)
    assert.ok(await entry(second).isDisabled())
    assert.ok(await entry(first).isEnabled())
    await entry(first).click()
    await click('任务看板')
    await page.locator('.card').filter({ hasText: '交接计划' }).first().click()
    await page.getByText('确认物料清单', { exact: true }).last().waitFor()
    await page.getByText('评论和活动记录尚未缓存，请联网查看。', { exact: true }).waitFor()
    assert.equal(await button(page, '编辑任务').count(), 0)
    assert.equal(await button(page, '发送评论').count(), 0)
    await page.keyboard.press('Escape')
    await openDocument(page)
    await page.locator('article .cm-content').first().click()
    await page.keyboard.insertText('离线交接备忘')
    await page.getByText('已存本机 · 待同步', { exact: true }).first().waitFor()
    const lastDocument = page.url()
    await click('协作文档')
    await page.getByRole('group', { name: '文档目录' }).waitFor({ state: 'hidden' })
    await click('回到个人空间')
    await projects()
    await manage(first).click()
    await page.getByText(/还有 1 项待同步/).waitFor()
    assert.ok(await button(page, '移除本机副本').isDisabled())
    await close()
    await stop()
    await start()
    await projects()
    await status('离线')
    assert.ok(await entry(second).isDisabled())
    // The project card must restore the actual draft, even when its folder
    // was collapsed. Selecting a document here would hide a routing failure.
    await resumeProject(page, first, 'doc')
    await page.locator('article .cm-content').first().waitFor()
    assert.equal(page.url(), lastDocument)
    assert.equal(await readDoc(page), '离线交接备忘')
    assert.equal(await button(page, '协作文档').getAttribute('aria-expanded'), 'false')
    await page.getByTestId('sync-status').click()
    gate.restore()
    await click('重新连接')
    await page.keyboard.press('Escape')
    await page.locator('.sync.success').first().waitFor()
    await click('回到个人空间')
    await projects()
    await remove(first)
    assert.equal((await a('/me')).projects.length, 3)
    await prepare(first)
    gate.cut()
    await stop()
    await start()
    await projects()
    await status('离线')
    await resumeProject(page, first, 'doc')
    // A fresh copy must reopen the synced document directly, without relying
    // on input while WebView2 is still mounting the restored route.
    await page.locator('article .cm-content').first().waitFor()
    assert.equal(page.url(), lastDocument)
    assert.equal(await readDoc(page), '离线交接备忘')
    await openDocument(page)
    assert.equal(await readDoc(page), '离线交接备忘')
    await stop()
    assert.deepEqual(errors, [])
  },
)
