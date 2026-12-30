// Wrap the web project's own SVG as a multi-resolution Windows icon.
import { createCanvas, loadImage } from '@napi-rs/canvas'
import { readFile, writeFile } from 'node:fs/promises'

const logo = await readFile(new URL('../../../apps/web/public/orbit.svg', import.meta.url), 'utf8')
const sizes = [16, 20, 24, 32, 40, 48, 64, 96, 128, 256]
const header = Buffer.alloc(6 + 16 * sizes.length)
header.writeUInt16LE(1, 2)
header.writeUInt16LE(sizes.length, 4)
const images = [header]
let offset = header.length
for (const [index, size] of sizes.entries()) {
  const canvas = createCanvas(size, size)
  // The SVG renderer doesn't apply stroke widths from CSS media queries.
  const markup = logo.replace(/class="(far|near|gap)"/g, (_, name) => {
    const rules = [...logo.matchAll(new RegExp('\\.' + name + '{stroke-width:(\\d+)}', 'g'))]
    return 'stroke-width="' + rules.at(size <= 20 ? -1 : 0)[1] + '"'
  })
  const icon = await loadImage(Buffer.from(markup))
  canvas.getContext('2d').drawImage(icon, 0, 0, size, size)
  const png = canvas.toBuffer('image/png')
  // WPF's default ICO decoder selects the 16 px frame even on HiDPI displays.
  if (size === 128) await writeFile(process.argv[3], png)
  const entry = 6 + 16 * index
  header[entry] = header[entry + 1] = size % 256
  header.writeUInt16LE(1, entry + 4)
  header.writeUInt16LE(32, entry + 6)
  header.writeUInt32LE(png.length, entry + 8)
  header.writeUInt32LE(offset, entry + 12)
  images.push(png)
  offset += png.length
}
await writeFile(process.argv[2], Buffer.concat(images))
