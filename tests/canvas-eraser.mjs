import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { createCanvas, loadImage } from '@napi-rs/canvas'
import { click, button, projectFlow } from './pi-workspace.mjs'
import { drawSample } from './ink-sample.mjs'
import { checkMenu } from './surfaces.mjs'

const out = 'test-results/eraser/'
await mkdir(out, { recursive: true })
const surface = (p) => p.locator('.surface[data-ready=true]')
const saved = (p) => p.locator('.sync.success').waitFor()
async function shot(page, label) {
  await page.evaluate(() => document.fonts.ready)
  await page.screenshot({ path: out + label + '.png', animations: 'disabled' })
}
async function palette(page) {
  const bar = page.getByRole('group', { name: '绘图工具' })
  await checkMenu(bar)
  const pen = await button(page, '画笔').boundingBox(),
    eraser = await button(page, '橡皮擦').boundingBox()
  assert.ok(Math.hypot(pen.x - eraser.x, pen.y - eraser.y) < 52)
  assert.ok(eraser.width >= 36 && eraser.height >= 36)
}
async function inkAt(page, x, y, hasInk) {
  await page.waitForFunction(
    ({ x, y, hasInk }) => {
      const canvas = document.querySelector('.surface canvas')
      const pixel = canvas
        .getContext('2d')
        .getImageData(Math.round(x * devicePixelRatio), Math.round(y * devicePixelRatio), 1, 1).data
      return (pixel[3] > 80 && pixel[2] > pixel[0] + 60) === hasInk
    },
    { x, y, hasInk },
  )
}
async function stroke(page, x, y, x2, y2) {
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x2, y2)
  await page.mouse.up()
}
async function clearRow(page, x, y, width) {
  await page.mouse.move(x - 12, y)
  await page.mouse.down()
  for (let row = 0; row < 6; row++) {
    const dy = y + row * 13
    await page.mouse.move(x + (row % 2 ? width : -12), dy)
    await page.mouse.move(x + (row % 2 ? -12 : width), dy)
  }
  await page.mouse.up()
}
function images(messages) {
  return messages.flatMap((m) =>
    Array.isArray(m.content)
      ? m.content.filter((c) => c.type === 'image_url').map((c) => c.image_url.url)
      : [],
  )
}

await projectFlow(async ({ a, f, joinProject, link, post, send, account }) => {
  await f.db.query(`UPDATE ai_models SET capabilities=capabilities || '{"vision":true}'::jsonb`)
  await a.reload()
  async function board(name) {
    const { id } = await post('/resources', { kind: 'canvas', name, key: randomUUID() })
    return link('canvas/' + id)
  }
  const path = await board('会议速记')
  await a.setViewportSize({ width: 1440, height: 900 })
  await a.goto(path)
  await surface(a).waitFor()
  let peer, mobile
  try {
    const select = await drawSample(a)
    const rect = await surface(a).boundingBox()
    const x = rect.x + Math.round((rect.width - 308) * 0.47),
      y = rect.y + Math.round(rect.height * 0.3)
    await palette(a)
    await select()
    await click(a, '识别笔迹')
    const thumb = (p) => p.locator('.ink-chip img')
    await thumb(a).waitFor()
    const expected = await thumb(a).getAttribute('src')
    await click(a, '关闭面板')
    await a.waitForFunction(
      (width) => document.querySelector('.surface').getBoundingClientRect().width === width,
      rect.width,
    )
    await click(a, '橡皮擦')
    await a.mouse.move(x + 142, y + 126)
    await a.locator('.eraser-cursor').waitFor()
    await shot(a, 'before')
    peer = await joinProject()
    await peer.goto(path)
    await surface(peer).waitFor()
    await click(peer, 'Pi 助手')
    await peer.locator('.suggest').getByText('识别笔迹').click()
    await thumb(peer).waitFor()
    const original = await thumb(peer).getAttribute('src')
    assert.notEqual(original, expected)
    await clearRow(a, x, y + 108, 142)
    await saved(a)
    await thumb(peer).waitFor({ state: 'detached' })
    assert.equal(await peer.getByLabel('发消息').inputValue(), '')
    await a.mouse.move(x + 142, y + 126)
    await shot(a, 'erased')
    await click(a, '撤销')
    await saved(a)
    const ask = async (reply) => {
      const trace = []
      await send(peer, '白板写了啥', ({ results, messages, call }) => {
        trace.push(messages)
        return results.length ? { text: reply } : call('read_canvas')
      })
      return trace.at(-1)
    }
    const first = await ask('明天 14:30\n开会')
    assert.deepEqual(images(first), [original])
    await button(peer, '放入白板').waitFor()
    await click(peer, '引用草稿')
    await button(peer, '移除当前引用').waitFor()
    await click(a, '重做')
    await saved(a)
    await button(peer, '放入白板').waitFor({ state: 'detached' })
    await button(peer, '移除当前引用').waitFor({ state: 'detached' })
    assert.equal(await button(peer, '引用草稿').count(), 0)
    const second = await ask('明天 14:30')
    assert.doesNotMatch(JSON.stringify(second), /开会/)
    assert.deepEqual(images(second), [expected])
    await writeFile(out + 'wire.png', Buffer.from(images(second)[0].split(',')[1], 'base64'))
    await shot(peer, 'same-thread')
    await clearRow(a, x, y, 326)
    await saved(a)
    await button(peer, '放入白板').waitFor({ state: 'detached' })
    const blank = await ask('白板是空的')
    assert.doesNotMatch(JSON.stringify(blank), /开会|明天|image_url|iVBOR/)
    assert.match(JSON.stringify(blank), /empty/)
    await shot(peer, 'blank')
    console.log(
      'PASS two accounts, 28→18→0 strokes, pending preview removed, actual wire PNG and same-thread context checked',
    )
    const line = await board('动线草图')
    await a.goto(line)
    await a.waitForURL(line)
    await a.getByText('动线草图', { exact: true }).first().waitFor()
    await surface(a).waitFor()
    const { x: ox, y: oy } = await surface(a).boundingBox()
    await peer.setViewportSize({ width: 1440, height: 900 })
    await peer.goto(line)
    await peer.reload()
    await surface(peer).waitFor()
    await click(peer, '适应画布')
    await click(a, '画笔')
    await stroke(a, ox + 400, oy + 240, ox + 720, oy + 240)
    await inkAt(a, 510, 240, true)
    await a.keyboard.press('e')
    assert.equal(await button(a, '橡皮擦').getAttribute('aria-pressed'), 'true')
    await a.mouse.move(ox + 510, oy + 200)
    await a.mouse.down()
    await a.mouse.move(ox + 510, oy + 285)
    await inkAt(a, 510, 240, false)
    await a.keyboard.press('Escape')
    await a.mouse.up()
    await inkAt(a, 510, 240, true)
    assert.equal(await button(a, '选择').getAttribute('aria-pressed'), 'true')
    await saved(a)
    await inkAt(peer, 510, 240, true)
    const pr = await surface(peer).boundingBox()
    // A removes the whole stroke offline. B erases the centre independently.
    await a.context().setOffline(true)
    await a.getByText('连接中断，正在重连', { exact: true }).first().waitFor()
    await click(a, '橡皮擦')
    await stroke(a, ox + 370, oy + 240, ox + 750, oy + 240)
    await a.getByText('离线 · 修改待同步', { exact: true }).first().waitFor()
    await inkAt(a, 496, 240, false)
    await click(peer, '橡皮擦')
    await stroke(peer, pr.x + 510, pr.y + 150, pr.x + 510, pr.y + 310)
    await inkAt(peer, 510, 240, false)
    await inkAt(peer, 496, 240, true)
    await saved(peer)
    await a.context().setOffline(false)
    await saved(a)
    await inkAt(peer, 496, 240, false)
    await click(a, '撤销')
    await saved(a)
    for (const page of [a, peer]) {
      await inkAt(page, 496, 240, true)
      await inkAt(page, 510, 240, false)
      await inkAt(page, 524, 240, true)
    }
    await click(peer, '选择')
    await peer.mouse.click(pr.x + 445, pr.y + 240)
    await click(peer, '识别笔迹')
    const png = Buffer.from((await thumb(peer).getAttribute('src')).split(',')[1], 'base64')
    await writeFile(out + 'concurrent-gap.png', png)
    const bitmap = await loadImage(png)
    const ctx = createCanvas(bitmap.width, bitmap.height).getContext('2d')
    ctx.drawImage(bitmap, 0, 0)
    const red = (x) => ctx.getImageData(32 + (x - 400) * 4, 32, 1, 1).data[0]
    assert.ok(red(496) < 50 && red(524) < 50 && red(510) === 255)
    await click(peer, '关闭面板')
    await click(peer, '撤销')
    await saved(peer)
    await inkAt(a, 510, 240, true)
    await peer.close()
    console.log('PASS offline full erasure and simultaneous peer cut, individual undo, Pi image gap')
    await click(a, '橡皮擦')
    await stroke(a, ox + 510, oy + 120, ox + 510, oy + 380)
    await inkAt(a, 510, 240, false)
    await inkAt(a, 496, 240, true)
    await inkAt(a, 524, 240, true)
    await a.keyboard.press('Control+z')
    await inkAt(a, 510, 240, true)
    await a.keyboard.press('Control+Shift+z')
    await inkAt(a, 510, 240, false)
    await saved(a)
    await a.reload()
    await surface(a).waitFor()
    await inkAt(a, 496, 240, true)
    await inkAt(a, 510, 240, false)
    await inkAt(a, 524, 240, true)
    await click(a, '橡皮擦')
    await a.mouse.move(ox + 510, oy + 276)
    await shot(a, 'cut')
    console.log('PASS live preview, Esc, keyboard undo/redo, physical gap and both ends after reload')
    // Zoom around an intact point. The screen-sized eraser must not grow
    // with the zoom, and copying the stroke must preserve both gaps.
    await a.mouse.move(ox + 625, oy + 240)
    await a.mouse.wheel(0, -385)
    await button(a, '200%').waitFor()
    await inkAt(a, 625, 240, true)
    await a.mouse.click(ox + 625, oy + 240)
    await inkAt(a, 625, 240, false)
    await inkAt(a, 611, 240, true)
    await inkAt(a, 639, 240, true)
    await a.keyboard.press('v')
    await a.mouse.click(ox + 670, oy + 240)
    await click(a, '复制')
    await inkAt(a, 689, 304, false)
    await inkAt(a, 675, 304, true)
    await inkAt(a, 703, 304, true)
    await inkAt(a, 459, 304, false)
    await a.keyboard.press('Escape')
    await a.mouse.click(ox + 650, oy + 384)
    await saved(a)
    await shot(a, 'zoom-copy')
    console.log('PASS eraser radius at 200% and copied geometry with both gaps')
    const touch = await board('手写工作区')
    mobile = await account(false, '唐宁', {
      viewport: { width: 320, height: 740 },
      hasTouch: true,
      isMobile: true,
      colorScheme: 'dark',
    })
    await mobile.goto(touch)
    await surface(mobile).waitFor()
    const tap = (name) => button(mobile, name).tap()
    const m = await surface(mobile).boundingBox()
    await palette(mobile)
    const device = await mobile.context().newCDPSession(mobile)
    const gesture = async (x1, y1, x2, y2, cancel = false) => {
      const at = (x, y) => [{ x: x + m.x, y: y + m.y }]
      const emit = (type, touchPoints) => device.send('Input.dispatchTouchEvent', { type, touchPoints })
      await emit('touchStart', at(x1, y1))
      await emit('touchMove', at(x2, y2))
      await emit(cancel ? 'touchCancel' : 'touchEnd', [])
    }
    await tap('画笔')
    await gesture(48, 215, 262, 215)
    await inkAt(mobile, 146, 215, true)
    await tap('橡皮擦')
    assert.equal(await button(mobile, '橡皮擦').getAttribute('aria-pressed'), 'true')
    await gesture(146, 176, 146, 250, true)
    await inkAt(mobile, 146, 215, true)
    await gesture(146, 176, 146, 250)
    await inkAt(mobile, 146, 215, false)
    await inkAt(mobile, 119, 215, true)
    await inkAt(mobile, 170, 215, true)
    await saved(mobile)
    await shot(mobile, 'touch-320')
    await tap('撤销')
    await inkAt(mobile, 146, 215, true)
    await tap('更多工具')
    await checkMenu(mobile.locator('.extra-tools'))
    await tap('重做')
    await inkAt(mobile, 146, 215, false)
    await mobile.setViewportSize({ width: 390, height: 844 })
    await mobile.emulateMedia({ colorScheme: 'light' })
    await palette(mobile)
    await saved(mobile)
    await shot(mobile, 'touch-390')
    console.log('PASS 320/390 touch palette, pointercancel, one swipe, undo and redo')
  } catch (e) {
    if (!a.isClosed()) await shot(a, 'failure')
    if (peer && !peer.isClosed()) await shot(peer, 'peer-failure')
    if (mobile && !mobile.isClosed()) await shot(mobile, 'touch-failure')
    throw e
  }
})
