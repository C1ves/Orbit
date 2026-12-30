import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createCanvas } from '@napi-rs/canvas'
import * as Y from 'yjs'
import { button, click, projectFlow } from './pi-workspace.mjs'
import { checkMenu, checkCanvasTools } from './surfaces.mjs'

const firstName = '校园开放日北门集合区及访客通道平面图.png'
const secondName = '校园访客入口与接待区.png'
function diagram(name, gate) {
  const canvas = createCanvas(840, 480)
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#eeeae1'
  ctx.fillRect(0, 0, 840, 480)
  ctx.fillStyle = '#d6e2d4'
  for (const x of [24, 458]) {
    ctx.fillRect(x, 24, 358, 180)
    ctx.fillRect(x, 278, 358, 178)
  }
  ctx.fillStyle = '#9ebe9d'
  for (const x of [50, 140, 523, 624, 716]) {
    ctx.beginPath()
    ctx.arc(x, 390, 25, 0, 2 * Math.PI)
    ctx.fill()
  }
  ctx.fillStyle = gate === 'A' ? '#5052ba' : '#c74325'
  const x = gate === 'A' ? 130 : 690
  ctx.fillRect(x - 80, 70, 160, 112)
  ctx.font = 'bold 48px sans-serif'
  ctx.fillStyle = '#ffffff'
  ctx.fillText(gate, x - 16, 142)
  return { name, mimeType: 'image/png', buffer: canvas.toBuffer('image/png') }
}

const surface = (page) => page.locator('.surface[data-ready=true]')
const saved = (page) => page.locator('.sync.success').waitFor()
const image = (page, file) => page.locator('.canvas-image[data-file="' + file + '"]')
const ready = (page, receipt) =>
  page
    .locator(
      '.canvas-image[data-file="' +
        receipt.id +
        '"][data-version="' +
        receipt.version +
        '"][data-state=ready]',
    )
    .waitFor()
const shot = (page, name) =>
  page.screenshot({ path: 'test-results/files/canvas-' + name + '.png', animations: 'disabled' })
async function drag(page, el, dx, dy) {
  const box = await el.boundingBox()
  assert.ok(box)
  const x = box.x + box.width / 2,
    y = box.y + box.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + dx, y + dy, { steps: 6 })
  await page.mouse.up()
}
async function run({ a, f, post, joinProject, account, project, base }) {
  const b = await joinProject()
  for (const page of [a, b]) {
    await click(page, '在线白板')
    await surface(page).waitFor()
  }
  const batch = (action, id) => post('/files/batch', { action, ids: [id], key: randomUUID() })
  async function snapshot() {
    const result = await f.db.query(
      "SELECT snapshot FROM resources WHERE project=$1 AND kind='canvas'",
      [project],
    )
    const doc = new Y.Doc()
    Y.applyUpdate(doc, result.rows[0].snapshot)
    const shapes = [...doc.getMap('shapes').values()].map((m) => m.toJSON())
    doc.destroy()
    return shapes.filter((s) => s.kind === 'image')
  }
  async function upload(file, params = {}) {
    const url =
      f.address + base + '/files/upload?' + new URLSearchParams({ key: randomUUID(), ...params })
    const response = await a.request.post(url, {
      headers: { origin: f.address, 'x-orbit': '1' },
      multipart: { file },
    })
    assert.equal(response.status(), 200, await response.text())
    return response.json()
  }

  await a.setViewportSize({ width: 1280, height: 720 })
  await button(a, '插入图片').waitFor()
  assert.ok(await a.locator('.palette').evaluate((el) => el.scrollHeight <= el.clientHeight))
  await click(a, '插入图片')
  await checkMenu(a.locator('.extra-tools'))
  await shot(a, 'insert-menu')
  await a.setViewportSize({ width: 1280, height: 900 })
  const chooser = a.waitForEvent('filechooser')
  await click(a, '上传图片')
  const file = diagram(firstName, 'A')
  const response = a.waitForResponse((r) => r.url().includes('/files/upload?'))
  await (await chooser).setFiles(file)
  const v1 = await (await response).json()
  await Promise.all([ready(a, v1), ready(b, v1)])
  await saved(a)
  await checkCanvasTools(a)
  const [first] = await snapshot()
  assert.deepEqual(Object.keys(first).sort(), ['at', 'file', 'h', 'kind', 'version', 'w'])
  assert.equal(first.file, v1.id)
  assert.equal(first.version, v1.version)
  await shot(a, 'uploaded')
  const original = await image(a, v1.id).boundingBox()
  await a.mouse.click(original.x + 10, original.y + 10)
  await drag(a, image(a, v1.id), -84, 42)
  await saved(a)
  const [moved] = await snapshot()
  assert.equal(Math.round(moved.at.x - first.at.x), -84)
  assert.equal(Math.round(moved.at.y - first.at.y), 42)
  await drag(a, button(a, '调整右下角尺寸'), 64, 40)
  await saved(a)
  const [resized] = await snapshot()
  assert.ok(resized.w > first.w)
  assert.ok(Math.abs(resized.w / resized.h - 840 / 480) < 0.01)
  await click(a, '撤销')
  await saved(a)
  assert.deepEqual((await snapshot())[0], moved)
  await click(a, '重做')
  await saved(a)
  assert.deepEqual((await snapshot())[0], resized)
  await click(a, '删除图形')
  await image(b, v1.id).waitFor({ state: 'detached' })
  assert.ok((await a.request.get(f.address + base + '/files/' + v1.id + '/content')).ok())
  await click(a, '撤销')
  await ready(b, v1)
  await shot(b, 'peer')

  const v2 = await upload(diagram(firstName, 'B'), { mode: 'update', target: v1.id, base: v1.version })
  const bounds = await image(b, v1.id).boundingBox()
  await b.mouse.dblclick(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2)
  await b.locator('.file-preview .old-version').waitFor()
  await click(b, '关闭预览')
  await button(b, '更新至最新版').waitFor()
  await ready(b, v1)
  await shot(b, 'pinned')
  await click(b, '预览图片')
  await b.locator('.file-preview .old-version').waitFor()
  const url = await b.locator('.file-preview .preview-viewport img').getAttribute('src')
  assert.equal(new URL(url, f.address).searchParams.get('version'), String(v1.version))
  await click(b, '关闭预览')
  await b.setViewportSize({ width: 320, height: 740 })
  await b.waitForFunction(
    () => document.querySelector('.canvas-image').getBoundingClientRect().width <= 288,
  )
  await checkCanvasTools(b)
  await shot(b, 'mobile-pinned')
  await b.setViewportSize({ width: 1280, height: 900 })
  await click(b, '适应画布')
  await click(b, '更新至最新版')
  await Promise.all([ready(a, v2), ready(b, v2), saved(b)])
  assert.deepEqual((await snapshot())[0], { ...resized, version: v2.version })
  await click(b, '撤销')
  await ready(a, v1)
  await click(b, '重做')
  await ready(a, v2)
  const folder = await post('/files/folders', { name: '设计素材', key: randomUUID() })
  await post('/files/batch', { action: 'move', ids: [v1.id], parent: folder.id, key: randomUUID() })
  const rename = await a.request.patch(f.address + base + '/files/' + v1.id, {
    headers: { origin: f.address, 'x-orbit': '1' },
    data: { name: '访客通道平面图.png' },
  })
  assert.equal(rename.status(), 200)
  await b.getByRole('img', { name: '访客通道平面图.png', exact: true }).waitFor()
  await shot(b, 'updated')
  await batch('trash', v1.id)
  await b.getByText('文件已移至回收站', { exact: true }).first().waitFor()
  assert.equal(await image(b, v1.id).locator('img').count(), 0)
  await shot(b, 'trashed')
  const impact = await post('/files/impact', { ids: [v1.id] })
  assert.ok(impact.resources.some((r) => r.kind === 'canvas'))
  await b.route('**/files/' + v1.id + '/content?*', (route) => route.fulfill({ status: 503 }), {
    times: 1,
  })
  await batch('restore', v1.id)
  await b.getByText('图片加载失败', { exact: true }).first().waitFor()
  await click(b, '重试加载图片')
  await Promise.all([ready(a, v2), ready(b, v2)])
  await b.reload()
  await ready(b, v2)
  await shot(b, 'restored')
  console.log(
    'PASS canvas image insertion, reference-only Yjs snapshot, aspect ratio, move, undo, peer sync, pinned versions, preview, trash and restore',
  )

  const v3 = await upload(diagram(secondName, 'A'))
  const m = await account(false, '许晨', {
    viewport: { width: 320, height: 740 },
    hasTouch: true,
    isMobile: true,
    colorScheme: 'dark',
  })
  await m.goto(b.url())
  await surface(m).waitFor()
  await ready(m, v2)
  const tap = (name) => button(m, name).tap()
  await tap('更多工具')
  await tap('插入图片')
  await checkMenu(m.locator('.extra-tools'))
  await shot(m, 'mobile-menu')
  await tap('从共享文件选择')
  await m.locator('.file-picker button').filter({ hasText: secondName }).tap()
  await Promise.all([ready(m, v3), ready(a, v3)])
  await checkCanvasTools(m)
  await shot(m, 'mobile')
  await tap('预览图片')
  await m.locator('.file-preview .preview-viewport img').waitFor()
  await m.goBack()
  await m.locator('.file-preview').waitFor({ state: 'detached' })
  await ready(m, v3)
  await tap('删除图形')
  await image(a, v3.id).waitFor({ state: 'detached' })
  await batch('trash', v1.id)
  await batch('purge', v1.id)
  await b.locator('.canvas-image[data-state=missing]').waitFor()
  await upload(diagram('访客通道平面图.png', 'A'), { parent: folder.id })
  await b.reload()
  await b.locator('.canvas-image[data-state=missing]').waitFor()
  assert.equal(await image(b, v1.id).locator('img').count(), 0)
  console.log('PASS compact image picker, preview return, permanent deletion and name reuse')
}
const dir = await mkdtemp(join(tmpdir(), 'orbit-canvas-'))
process.env.ORBIT_UPLOADS = dir
try {
  await projectFlow(run)
} finally {
  await rm(dir, { recursive: true, force: true })
}
