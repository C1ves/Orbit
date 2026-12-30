import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { projectFlow, button, click } from './pi-workspace.mjs'

const folder = '活动策划及跨部门评审反馈'.repeat(7)
const archive = '活动资料与最终评审反馈'.repeat(7) + '_v24.tar.gz'
const files = [
  'a.csv',
  '方案.docx',
  '总结.pptx',
  '预算.xlsx',
  '审阅.pdf',
  '活动.md',
  '清单.txt',
  '记录',
  '彩排.mp3',
  '活动.mov',
  '设计.psd',
  '示意图.svg',
  '代码.ts',
  '模型.stl',
  '数据.abc',
  '含中文.实验室自定义格式',
  archive,
]
async function attach(page, names, body = '资料') {
  const input = page.waitForEvent('filechooser')
  await click(page, '上传文件')
  await (
    await input
  ).setFiles(
    names.map((name) => ({ name, mimeType: 'application/octet-stream', buffer: Buffer.from(body) })),
  )
}

async function fits(page) {
  const overflow = await page.evaluate(async () => {
    await document.fonts.ready
    const nodes = document.querySelectorAll(
      '.file-tools,.library-options,.file-total,.file-scroll,.file-entries,.file-main,.file-caption,.file-cell:not(.owner),.transfer-list,.preview-stage,.preview-details,.preview-actions,.drop-overlay h2',
    )
    return Array.from(nodes)
      .filter((el) => el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1)
      .map((el) => el.className)
  })
  assert.deepEqual(overflow, [], 'Overflow at ' + page.viewportSize().width)
}

async function run({ a: page, post, f, base }) {
  const resize = (width) => page.setViewportSize({ width, height: 720 })
  const act = (name) => click(page, name)
  const pane = page.locator('.file-scroll')
  const target = button(page, '打开文件夹 · ' + folder)
  const tray = page.locator('.file-transfers')
  const fold = tray.locator('header > button:first-child')
  const closeQueue = () => act('关闭上传记录')
  await post('/files/folders', { key: randomUUID(), parent: null, name: folder })
  await page
    .getByRole('navigation', { name: '工作区' })
    .getByRole('button', { name: '共享文件', exact: true })
    .click()
  await target.waitFor()
  await page.evaluate(() => (document.documentElement.style.fontSize = '125%'))
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await resize(1024)

  // Hold the first requests until we have checked both tray states. Then send to the real API.
  const gate = Promise.withResolvers()
  await page.route(
    '**/files/upload?*',
    async (route) => {
      await gate.promise
      await route.continue()
    },
    { times: 3 },
  )
  try {
    await attach(page, files)
    await tray.locator('article progress').nth(2).waitFor()
    assert.equal(
      await tray
        .locator('.file-name[title="a.csv"]')
        .evaluate(
          (e) =>
            e.scrollWidth <= e.clientWidth + 1 &&
            getComputedStyle(e, '::after').content.includes('.csv'),
        ),
      true,
    )
    await fold.click()
    await tray.locator('.transfer-bars progress').nth(2).waitFor()
    assert.equal(await tray.locator('.transfer-drawer').evaluate((e) => e.inert), true)
    await fold.click()
    await tray.locator('article progress').nth(2).waitFor()
    await fits(page)
  } finally {
    gate.resolve()
  }
  await closeQueue()
  await button(page, '预览 · ' + archive).waitFor()

  const anchor = await pane.evaluate((el) => {
    const item = el.querySelectorAll('.file-item:not(.folder)')[5]
    el.scrollTop += item.getBoundingClientRect().top - el.getBoundingClientRect().top
    return item.dataset.fileId
  })
  for (const mode of ['列表视图', '网格视图', '列表视图']) {
    await act(mode)
    assert.ok(
      await pane.evaluate((el, id) => {
        const row = el.querySelector('[data-file-id="' + id + '"]').getBoundingClientRect()
        const box = el.getBoundingClientRect()
        const header = el.querySelector('.library-list-header')?.offsetHeight || 0
        return row.top >= box.top + header - 1 && row.bottom <= box.bottom + 1
      }, anchor),
      'lost reading position in ' + mode,
    )
  }
  await pane.evaluate((el) => (el.scrollTop = el.scrollHeight))
  await act('网格视图')
  assert.ok(await pane.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop < 2))
  await pane.evaluate((el) => (el.scrollTop = 0))
  await act('列表视图')
  const names = ['方案.docx', '预算.xlsx', '总结.pptx', '审阅.pdf', '清单.txt', '记录', '代码.ts']
  const symbols = await Promise.all(
    names.map((name) =>
      button(page, '预览 · ' + name)
        .locator('.file-art svg')
        .getAttribute('class'),
    ),
  )
  assert.equal(new Set(symbols).size, names.length)
  const label = button(page, '预览 · ' + archive).locator('.file-name')
  assert.equal(await label.innerText(), archive)
  assert.equal(await label.getAttribute('data-tail'), 'v24.tar.gz')
  const custom = button(page, '预览 · 含中文.实验室自定义格式').locator('.file-name')
  assert.equal(await custom.getAttribute('data-tail'), null)

  await target.hover()
  const flap = target.locator('.glyph-detail').first()
  const transform = () => flap.evaluate((el) => getComputedStyle(el).transform)
  await page.waitForFunction(
    () => getComputedStyle(document.querySelector('.folder .glyph-detail')).transform !== 'none',
  )
  await page.evaluate(() => (document.documentElement.dataset.motion = 'reduce'))
  assert.equal(await transform(), 'none')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.evaluate(() => delete document.documentElement.dataset.motion)
  assert.equal(await transform(), 'none')

  for (const width of [1360, 1024, 804, 760, 661, 660, 481, 480, 390, 320]) {
    await resize(width)
    await fits(page)
    await act('网格视图')
    await fits(page)
    await act('列表视图')
  }
  const drag = await page.evaluateHandle(() => {
    const data = new DataTransfer()
    data.items.add(new File(['附件'], '拖入资料.txt', { type: 'text/plain' }))
    return data
  })
  await target.dispatchEvent('dragover', { dataTransfer: drag })
  await page.locator('.folder.over').waitFor()
  assert.equal(await page.locator('.drop-overlay h2 bdi').textContent(), folder)
  await fits(page)
  await target.dispatchEvent('drop', { dataTransfer: drag })
  await closeQueue()
  const library = await (await page.request.get(f.address + base + '/files')).json()
  const file = (name) => library.entries.find((row) => row.name === name)
  assert.equal(file('拖入资料.txt').parent, file(folder).id)

  await attach(page, [archive], '新版资料')
  await act('更新版本')
  await closeQueue()
  await act('更多操作 · ' + archive)
  await act('版本与详情')
  await button(page, '查看 v1').waitFor()
  const title = page.locator('.preview-layout h2')
  assert.equal(await title.innerText(), archive)
  assert.equal(
    await title.evaluate((el) => {
      const selection = window.getSelection()
      selection.selectAllChildren(el)
      const name = selection.toString()
      selection.removeAllRanges()
      return name
    }),
    archive,
  )
  await fits(page)
  await resize(1280)
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'no-preference' })
  for (const n of [1, 2, 1, 2]) {
    await act('查看 v' + n)
    await page
      .locator('.viewing .version-open[aria-label="查看 v' + n + '"][aria-pressed=true]')
      .waitFor()
    assert.equal(await page.locator('.preview-details .viewing').count(), 1)
    assert.equal(await page.locator('.revision-button').innerText(), 'v' + n)
  }
  await fits(page)
  await act('关闭预览')
}

const temp = await mkdtemp(join(tmpdir(), 'orbit-file-motion-'))
process.env.ORBIT_UPLOADS = temp
process.env.PI_MODE = 'off'
try {
  await projectFlow(run, { seedModel: false })
  console.log(
    'File layouts, icons, motion preferences, drop target, upload tray and version changes passed',
  )
} finally {
  await rm(temp, { recursive: true, force: true })
}
