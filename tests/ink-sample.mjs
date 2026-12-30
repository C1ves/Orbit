import { click } from './pi-workspace.mjs'

// Hand-drawn polylines in whiteboard units. The two rows use 18 and 10
// strokes, including two single taps for punctuation.
const first = [
  [
    [4, 11],
    [5, 53],
  ],
  [
    [4, 12],
    [22, 10],
    [21, 51],
  ],
  [
    [6, 30],
    [20, 29],
  ],
  [
    [5, 49],
    [20, 48],
  ],
  [
    [33, 6],
    [32, 27],
    [30, 46],
    [26, 56],
    [21, 62],
  ],
  [
    [33, 7],
    [54, 5],
    [55, 30],
    [54, 57],
    [53, 62],
    [44, 58],
  ],
  [
    [34, 22],
    [52, 21],
  ],
  [
    [32, 38],
    [53, 36],
  ],
  [
    [79, 10],
    [95, 9],
    [118, 7],
  ],
  [
    [71, 31],
    [93, 29],
    [124, 27],
  ],
  [
    [97, 9],
    [96, 22],
    [92, 36],
    [87, 47],
    [78, 56],
    [69, 60],
  ],
  [
    [96, 29],
    [104, 43],
    [114, 53],
    [126, 58],
  ],
  [
    [153, 22],
    [166, 11],
    [164, 56],
  ],
  [
    [201, 9],
    [181, 40],
    [211, 39],
    [202, 39],
    [202, 21],
    [201, 55],
  ],
  [[225, 23]],
  [[225, 46]],
  [
    [241, 15],
    [251, 11],
    [261, 11],
    [266, 15],
    [264, 21],
    [253, 30],
    [263, 30],
    [268, 36],
    [267, 45],
    [260, 53],
    [248, 54],
    [241, 50],
  ],
  [
    [295, 10],
    [287, 13],
    [282, 23],
    [281, 40],
    [284, 50],
    [292, 54],
    [300, 53],
    [306, 44],
    [308, 25],
    [305, 15],
    [298, 10],
    [295, 10],
  ],
]
const second = [
  [
    [6, 8],
    [26, 7],
    [51, 6],
  ],
  [
    [1, 31],
    [25, 29],
    [57, 27],
  ],
  [
    [19, 9],
    [18, 33],
    [16, 46],
    [12, 54],
    [6, 60],
  ],
  [
    [40, 9],
    [40, 59],
  ],
  [
    [96, 3],
    [88, 14],
    [78, 24],
    [66, 30],
  ],
  [
    [96, 5],
    [107, 15],
    [116, 20],
    [128, 24],
  ],
  [
    [81, 28],
    [112, 26],
  ],
  [
    [72, 41],
    [97, 39],
    [122, 38],
  ],
  [
    [94, 40],
    [83, 54],
    [78, 58],
    [115, 54],
  ],
  [
    [106, 47],
    [113, 52],
    [119, 60],
  ],
]
export async function drawSample(page) {
  const area = await page.locator('.surface').boundingBox()
  const x = area.x + Math.round((area.width - 308) * 0.47)
  const y = area.y + Math.round(area.height * 0.3)
  await click(page, '画笔')
  for (const [dy, strokes] of [
    [0, first],
    [110, second],
  ]) {
    for (const [start, ...rest] of strokes) {
      await page.mouse.move(x + start[0], y + dy + start[1])
      await page.mouse.down()
      for (const [dx, sy] of rest) await page.mouse.move(x + dx, y + dy + sy)
      await page.mouse.up()
    }
  }
  await click(page, '选择')
  await page.mouse.click(x - 32, y - 32)
  await page.getByText('已保存', { exact: true }).waitFor()
  return async (rows = 'first') => {
    await click(page, '框选')
    await page.mouse.move(x - 16, y + (rows === 'second' ? 90 : -16))
    await page.mouse.down()
    await page.mouse.move(x + 324, y + (rows === 'first' ? 81 : 190), { steps: 8 })
    await page.mouse.up()
  }
}
