import { openDocument } from './open-document.mjs'
import assert from 'node:assert/strict'
import { button, click, projectFlow, shot } from './pi-workspace.mjs'
import { select } from './select.mjs'

const size = (width) => ({ width, height: width < 500 ? 800 : 900 })
const names = [
  'Orbit Flash',
  'Orbit Pro',
  '研究组 · DeepSeek 长上下文推理与资料归纳专用模型 2026 年 12 月特别版',
]
const labels = ['资料范围', '选择模型']
const prompt = '结合项目里刚刚更新的记录，整理明天的准备事项。'
await projectFlow(async ({ a, f, model, link, send, account }) => {
  await f.db.query('UPDATE ai_models SET name=$1 WHERE id=$2', [names[0], model])
  async function add(name) {
    await f.db.query(
      `INSERT INTO ai_models(name,upstream,protocol,connection,enabled,capabilities,project)
    SELECT $1,$2,protocol,connection,true,capabilities,project FROM ai_models WHERE id=$3`,
      [name, crypto.randomUUID(), model],
    )
  }
  await add(names[1])
  await add(names[2])
  await f.db.query('UPDATE project_pi SET selectable=true')
  await a.reload()
  await openDocument(a)
  await a.locator('article .cm-content').first().click()
  await click(a, 'Pi 助手')
  const field = a.getByLabel('发消息')
  const scope = a.getByRole('combobox', { name: '资料范围', exact: true })
  const chosen = a.getByRole('combobox', { name: '选择模型', exact: true })
  await chosen.waitFor()
  assert.equal(await chosen.evaluate((el) => el.tagName), 'BUTTON')
  const reply = await send(a, '本周现场准备进展如何？', () => ({
    text: '签到名单已经确认。\n\n- 东门的引导牌今天交付。\n- 明早九点前，需要把志愿者分组发给各负责人。',
  }))
  await reply.waitFor()
  await field.fill(prompt)
  async function openCards(mode) {
    for (const width of [1280, 1440, 1024, 390, 320])
      for (const theme of ['light', 'dark']) {
        await a.setViewportSize(size(width))
        await a.emulateMedia({ colorScheme: theme })
        await a.waitForTimeout(100)
        const frame = await a.locator('.feed').boundingBox()
        for (const [i, label] of labels.entries()) {
          const pick = i ? chosen : scope
          await field.focus()
          await field.evaluate((el) => el.setSelectionRange(5, 9))
          await pick.click()
          const name = 'pi-' + mode + '-' + (i ? 'model' : 'scope') + '-' + width + '-' + theme
          {
            const popup = a.locator('.choice-panel:popover-open')
            await popup.waitFor()
            const card = await popup.boundingBox(),
              anchor = await pick.boundingBox()
            assert.equal(await popup.locator('[role=option][aria-selected=true] svg').count(), 1)
            assert.ok(
              card.x >= 8 && card.x + card.width <= width - 8 && card.y >= 8,
              name + ' outside viewport',
            )
            assert.ok(card.y + card.height <= anchor.y - 4, name + ' did not open upward')
            assert.ok(card.width >= 220 && card.height >= 136, JSON.stringify(card))
            assert.ok(
              await popup.evaluate(
                (el) =>
                  el.clientWidth + 1 >= el.scrollWidth &&
                  [...el.querySelectorAll('[role=option]')].every(
                    (row) => row.offsetHeight >= 40 && row.clientWidth + 1 >= row.scrollWidth,
                  ),
              ),
            )
            assert.deepEqual(await a.locator('.feed').boundingBox(), frame)
            const footer = a.locator('.composer .options')
            assert.ok(
              await footer.evaluate((el) => {
                const edge = el.querySelector('.send-prompt').getBoundingClientRect().right
                return (
                  el.scrollWidth <= el.clientWidth + 1 &&
                  Math.abs(el.getBoundingClientRect().right - edge) < 2
                )
              }),
              name + ' footer alignment',
            )
            await shot(a, name)
            await popup.getByRole('option').last().hover()
            if (width === 1280 && theme === 'dark') await shot(a, name + '-hover')
          }
          await a.keyboard.press('Escape')
          {
            assert.equal(await a.locator('[role=listbox]').count(), 0)
            assert.deepEqual(
              await field.evaluate((el) => [
                el === document.activeElement,
                el.selectionStart,
                el.selectionEnd,
              ]),
              [true, 5, 9],
            )
            assert.equal(await field.inputValue(), prompt)
          }
        }
      }
    await a.setViewportSize(size(1280))
    await a.emulateMedia({ colorScheme: 'light' })
  }
  await openCards('side')
  await click(a, '展开对话')
  await a.locator('.assistant.full .composer').waitFor()
  await openCards('full')
  await scope.click()
  await a.keyboard.press('ArrowUp')
  assert.equal(await scope.innerText(), '任务、文档与白板')
  await a.keyboard.press('Enter')
  assert.equal(await scope.innerText(), '仅消息与附件')
  await chosen.click()
  await a.keyboard.press('End')
  assert.equal(await chosen.innerText(), names[0])
  await a.keyboard.press('Enter')
  assert.equal(await chosen.innerText(), names[2])
  await a.setViewportSize(size(320))
  await shot(a, 'pi-long-model-320')
  await chosen.click()
  await a.mouse.click(10, 100)
  assert.equal(await chosen.getAttribute('aria-expanded'), 'false')
  await select(a, '选择模型', names[1])
  assert.equal(await chosen.innerText(), names[1])
  assert.equal(await field.inputValue(), prompt)
  async function checkKeyboard(name) {
    await a.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    )
    const geometry = await a.locator('.composer').evaluate((el) => {
      const input = el.querySelector('textarea')
      const field = input.getBoundingClientRect()
      const line = parseFloat(getComputedStyle(input).lineHeight)
      const send = el.querySelector('.send-prompt').getBoundingClientRect()
      const card = el.getBoundingClientRect()
      const bottom = visualViewport.height + visualViewport.offsetTop
      const hit = el
        .querySelector('.send-prompt')
        .contains(document.elementFromPoint(send.left + send.width / 2, send.top + send.height / 2))
      return {
        inside:
          field.top >= Math.max(card.top, visualViewport.offsetTop) &&
          field.bottom <= send.top + 1 &&
          send.bottom <= Math.min(card.bottom, bottom) + 1,
        hit,
        wholeLines: input.clientHeight % line === 0,
        endVisible:
          input.selectionEnd === input.value.length &&
          input.scrollTop + input.clientHeight >= input.scrollHeight - 1,
        fieldTop: field.top,
        sendBottom: send.bottom,
        cardBottom: card.bottom,
        bottom,
      }
    })
    await shot(a, name)
    assert.ok(
      geometry.inside && geometry.hit && geometry.wholeLines && geometry.endVisible,
      name + ' ' + JSON.stringify(geometry),
    )
  }
  const lines = [...Array(6).fill(prompt), '最后一行，等到周五再确定。'].join('\n')
  await field.fill(lines)
  await field.press('Control+Home')
  await field.press('Control+End')
  // Chromium may align a caret to the glyph edge, 2px inside the line box.
  await a.waitForFunction(() => {
    const input = document.querySelector('.composer textarea')
    return input.scrollTop > 0 && input.scrollHeight - input.scrollTop <= input.clientHeight + 2
  })
  await a.setViewportSize({ width: 320, height: 322 })
  await field.focus()
  await checkKeyboard('pi-keyboard-320')
  await a.setViewportSize(size(390))
  await field.focus()
  await a.evaluate(() => {
    Object.defineProperty(visualViewport, 'height', { value: 360, configurable: true })
    visualViewport.dispatchEvent(new Event('resize'))
  })
  await a.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
  )
  await checkKeyboard('pi-keyboard-overlay')
  // Reading an earlier line with the caret still at the end must not snap the
  // scroll position back down on the next keyboard resize.
  await field.evaluate((el) => {
    el.scrollTop = 48
  })
  await a.waitForFunction(() => document.querySelector('.composer textarea').scrollTop === 48)
  await a.evaluate(() => new Promise(requestAnimationFrame))
  await a.evaluate(() => {
    Object.defineProperty(visualViewport, 'height', { value: 500, configurable: true })
    visualViewport.dispatchEvent(new Event('resize'))
  })
  await a.waitForFunction(() => document.querySelector('.composer textarea').clientHeight > 48)
  assert.ok(await field.evaluate((el) => el.scrollTop <= 50 && el.selectionEnd === el.value.length))
  await field.press('Control+Home')
  await a.waitForFunction(() => document.querySelector('.composer textarea').scrollTop <= 2)
  await a.evaluate(() => {
    delete visualViewport.height
    visualViewport.dispatchEvent(new Event('resize'))
  })
  await a.waitForFunction(() => document.querySelector('.composer textarea').clientHeight > 48)
  assert.ok(await field.evaluate((el) => el.scrollTop <= 2 && el.selectionEnd === 0))
  await field.fill(prompt)
  await a.setViewportSize({ width: 390, height: 370 })
  await chosen.click()
  await shot(a, 'pi-short-viewport')
  const menu = a.locator('.choice-panel')
  assert.ok(
    await menu.evaluate((el) => {
      const b = el.getBoundingClientRect()
      return (
        b.top >= 8 &&
        b.bottom <= innerHeight - 8 &&
        el.contains(document.elementFromPoint(b.x + 20, b.y + 24))
      )
    }),
  )
  await a.keyboard.press('Escape')
  for (const name of ['方案推理', '方案推理', '项目资料检索', '多语言']) await add(name)
  const touch = await account(false, '唐宁', { isMobile: true, hasTouch: true, viewport: size(390) })
  await touch.goto(link('pi'))
  await touch.getByLabel('资料范围', { exact: true }).tap()
  await touch.getByRole('option', { name: '项目资料及评论' }).tap()
  assert.equal(await touch.getByLabel('资料范围').innerText(), '项目资料及评论')
  await touch.getByLabel('选择模型', { exact: true }).tap()
  await shot(touch, 'pi-model-touch')
  const duplicates = await touch.getByRole('option', { name: /方案推理/ }).allInnerTexts()
  assert.equal(new Set(duplicates).size, 2)
  await touch.getByLabel('搜索选择模型').fill('项目资料')
  await touch.getByRole('option', { name: '项目资料检索' }).tap()
  assert.equal(await touch.getByLabel('选择模型').innerText(), '项目资料检索')
  await button(touch, '发送').waitFor()
  assert.equal((await f.db.query('select count(*)::int n from ai_calls')).rows[0].n, 1)
  console.log(
    'PASS Pi popovers: 40 view/width/theme combinations, long and duplicate names, edge, caret, keyboard, mouse, touch and no extra requests',
  )
})
