import assert from 'node:assert/strict'

// Measure the unhovered view. A gap alone can hide a transparent card in a dense column.
export async function checkCards(page) {
  const values = await page.locator('.lane.selected').evaluate((lane) => {
    const [first, second] = lane.querySelectorAll('.card')
    const style = getComputedStyle(first)
    return {
      background: style.backgroundColor,
      lane: getComputedStyle(lane).backgroundColor,
      edge: parseFloat(style.borderTopWidth),
      radius: parseFloat(style.borderTopLeftRadius),
      gap: second.getBoundingClientRect().top - first.getBoundingClientRect().bottom,
    }
  })
  assert.notEqual(values.background, 'rgba(0, 0, 0, 0)')
  assert.notEqual(values.background, values.lane)
  assert.ok(values.edge >= 1 && values.radius > 0 && values.gap >= 8, JSON.stringify(values))
}

export async function checkMenu(menu, avoidSelection = false) {
  await menu.waitFor({ state: 'visible' })
  const position = await menu.evaluate(async (element, avoid) => {
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    const { left, right, top, bottom } = element.getBoundingClientRect()
    const range = window.getSelection()
    const selected =
      avoid && range.rangeCount
        ? [...range.getRangeAt(0).getClientRects()].filter((r) => r.width && r.height)
        : []
    return {
      inside: left >= 0 && top >= 0 && right <= innerWidth && bottom <= innerHeight,
      overflow: element.scrollWidth > element.clientWidth + 1,
      overlap: selected.some(
        (r) => r.left < right && r.right > left && r.top < bottom && r.bottom > top,
      ),
    }
  }, avoidSelection)
  assert.deepEqual(position, { inside: true, overflow: false, overlap: false })
}

export async function checkCanvasTools(page) {
  const toolbar = page.locator('.context')
  await checkMenu(toolbar)
  const collisions = await toolbar.evaluate((element) => {
    const rect = element.getBoundingClientRect()
    return [...document.querySelectorAll('.palette, .zoom, .note-link')]
      .filter((el) => {
        const r = el.getBoundingClientRect()
        return (
          r.width > 0 &&
          rect.top < r.bottom &&
          rect.bottom > r.top &&
          rect.right > r.left &&
          rect.left < r.right
        )
      })
      .map((el) => el.className)
  })
  assert.deepEqual(collisions, [])
}
