import { createCanvas, PDFDocument } from '@napi-rs/canvas'

function poster(ctx, north) {
  const ink = '#15283e'
  ctx.fillStyle = north ? '#d9ebe6' : '#e4e9f8'
  ctx.fillRect(0, 0, 840, 520)
  ctx.fillStyle = ink
  ctx.font = 'bold 42px "Microsoft YaHei", "WenQuanYi Zen Hei", "Noto Sans CJK JP", sans-serif'
  ctx.fillText('校园导览', 46, 78)
  ctx.font = '22px "Microsoft YaHei", "WenQuanYi Zen Hei", "Noto Sans CJK JP", sans-serif'
  ctx.fillText('01   报到处     /     02   创新工坊     /     03   图书馆', 46, 130)
  ctx.strokeStyle = '#fff'
  ctx.lineWidth = 22
  ctx.beginPath()
  ctx.moveTo(50, 300)
  ctx.lineTo(792, 300)
  ctx.moveTo(410, 176)
  ctx.lineTo(410, 480)
  ctx.stroke()
  const spots = [
    [98, 212, 210, 64],
    [196, 352, 160, 96],
    [472, 180, 128, 88],
    [486, 350, 212, 94],
    [636, 180, 104, 88],
  ]
  ctx.fillStyle = north ? '#b4cebe' : '#c3cce3'
  for (const [x, y, w, h] of spots) {
    ctx.beginPath()
    ctx.roundRect(x, y, w, h, 8)
    ctx.fill()
  }
  ctx.strokeStyle = north ? '#387968' : '#4b55be'
  ctx.lineWidth = 5
  ctx.setLineDash([12, 8])
  ctx.beginPath()
  ctx.moveTo(north ? 410 : 742, north ? 186 : 300)
  ctx.lineTo(410, 300)
  ctx.lineTo(196, 300)
  ctx.lineTo(196, 370)
  ctx.stroke()
  ctx.setLineDash([])
  ctx.fillStyle = ink
  for (const [i, [x, y]] of [
    [north ? 410 : 742, north ? 186 : 300],
    [410, 300],
    [196, 370],
  ].entries()) {
    ctx.fillStyle = ink
    ctx.beginPath()
    ctx.arc(x, y, 24, 0, 2 * Math.PI)
    ctx.fill()
    ctx.fillStyle = '#fff'
    ctx.font = 'bold 18px sans-serif'
    ctx.fillText('0' + (i + 1), x - 12, y + 7)
  }
}
export function mapFile(north = false) {
  const c = createCanvas(840, 520)
  poster(c.getContext('2d'), north)
  return { name: '校园导览图.png', mimeType: 'image/png', buffer: c.toBuffer('image/png') }
}
export function plan(north = false) {
  const doc = new PDFDocument()
  for (let page = 1; page <= 2; page++) {
    const c = doc.beginPage(640, 820)
    c.fillStyle = '#3e5489'
    c.font = 'bold 15px sans-serif'
    c.fillText('CAMPUS  /  OPEN DAY', 50, 70)
    c.fillStyle = '#15283e'
    c.font = 'bold 38px "Microsoft YaHei", "WenQuanYi Zen Hei", "Noto Sans CJK JP", sans-serif'
    c.fillText(page === 1 ? '校园游园会' : north ? '北门集合' : '东门集合', 50, 163)
    c.font = '21px "Microsoft YaHei", "WenQuanYi Zen Hei", "Noto Sans CJK JP", sans-serif'
    c.fillStyle = '#44596b'
    c.fillText(page === 1 ? '活动方案与当日安排' : '上午 09:00    志愿者签到、分发手册', 50, 218)
    c.save()
    c.translate(50, 288)
    c.scale(0.64, 0.64)
    poster(c, north)
    c.restore()
    c.font = '16px "Microsoft YaHei", "WenQuanYi Zen Hei", "Noto Sans CJK JP", sans-serif'
    c.fillStyle = '#44596b'
    c.fillText('活动方案    /    ' + (north ? '第二版' : '第一版'), 50, 756)
    c.fillText(page + ' / 2', 540, 756)
    doc.endPage()
  }
  return { name: '活动方案.pdf', mimeType: 'application/pdf', buffer: doc.close() }
}
export const noteFile = (
  name = '志愿者手册.md',
  body = '# 志愿者手册\n\n## 接待安排\n\n9:00 在签到处领取手册。\n\n- 核对名单\n- 协助分流\n\n<script>window.remote=true</script>\n\n![禁止自动外连](https://orbit.invalid/external.png)',
) => ({ name, mimeType: 'text/plain', buffer: Buffer.from(body) })
export function audioFile() {
  const bytes = Buffer.alloc(44 + 16000 * 4)
  bytes.write('RIFF')
  bytes.writeUInt32LE(bytes.length - 8, 4)
  bytes.write('WAVEfmt ', 8)
  bytes.writeUInt32LE(16, 16)
  bytes.writeUInt16LE(1, 20)
  bytes.writeUInt16LE(1, 22)
  bytes.writeUInt32LE(8000, 24)
  bytes.writeUInt32LE(16000, 28)
  bytes.writeUInt16LE(2, 32)
  bytes.writeUInt16LE(16, 34)
  bytes.write('data', 36)
  bytes.writeUInt32LE(bytes.length - 44, 40)
  return { name: '现场录音.wav', mimeType: 'audio/wav', buffer: bytes }
}
