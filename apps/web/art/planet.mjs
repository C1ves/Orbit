import { chromium } from 'playwright'
import fs from 'node:fs'
// Optional asset source. Run node apps/web/art/planet.mjs to bake the two textures.
// The app only loads the finished WebP files.
function planet({ size, tilt, light, weather, colors, grain, seed = 854 }) {
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')
  canvas.width = canvas.height = size
  const pixels = ctx.createImageData(size, size)
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
  const map = Float32Array.from({ length: 65536 }, () => random() - 0.5)
  const mix = (a, b, t) => a + (b - a) * t
  const ease = (t) => t * t * (3 - 2 * t)
  const clamp = (t) => Math.max(0, Math.min(1, t))
  const sample = (i, j) => map[(i & 255) + ((j & 255) << 8)]
  const noise = (x, y) => {
    const i = Math.floor(x),
      j = Math.floor(y),
      u = ease(x - i),
      v = ease(y - j)
    return mix(mix(sample(i, j), sample(i + 1, j), u), mix(sample(i, j + 1), sample(i + 1, j + 1), u), v)
  }
  const turbulent = (u, v) =>
    noise(u, v) + 0.5 * noise(u * 2, v * 2) + 0.25 * noise(u * 4, v * 4) + 0.125 * noise(u * 8, v * 8)
  const cos = Math.cos(tilt),
    sin = Math.sin(tilt),
    incline = 88 / 320,
    axis = Math.sqrt(1 - incline ** 2)
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const dx = ((x + 0.5) * 2) / size - 1,
        dy = ((y + 0.5) * 2) / size - 1
      const r2 = dx * dx + dy * dy
      if (r2 > 1) continue
      // Project the cloud bands onto a tilted sphere.
      const z = Math.sqrt(1 - r2),
        u = dx * cos - dy * sin,
        v = (dy * cos + dx * sin) * axis - z * incline
      const distort = weather * (0.015 * turbulent(8 * u, 8 * v) + 0.006 * noise(u * 24, v * 27))
      const a = v + distort
      const belts =
        noise(u * 0.85, 12 * a) * 0.27 +
        turbulent(1.8 * u, 50 * a) * 0.19 +
        noise(2 * u, 352 * a) * 0.058
      // A cool rim on the unlit side keeps the contour legible on charcoal.
      const lambert = -(dx * 0.56 + dy * 0.83) * Math.cos(light) + z * Math.sin(light)
      const edge = Math.pow(1 - z, 3.5)
      const fill = clamp(0.5 + 0.57 * lambert)
      const illumination = clamp(fill + weather * belts * (0.23 + fill * 0.77) + edge * 0.25)
      const from = colors.findLastIndex(([x]) => x < illumination)
      const [a0, ...rgb0] = colors[Math.max(from, 0)]
      const [a1, ...rgb1] = colors[Math.max(from, 0) + 1]
      const dither = (random() + random() + random() - 1.5) * grain * (0.35 + 0.65 * fill)
      const index = (y * size + x) * 4
      for (let k = 0; k < 3; k++)
        pixels.data[index + k] = mix(rgb0[k], rgb1[k], (illumination - a0) / (a1 - a0)) + dither
      pixels.data[index + 3] = Math.round(clamp(((1 - r2) * size) / 4) * 255)
    }
  ctx.putImageData(pixels, 0, 0)
  return canvas.toDataURL('image/webp', 0.82)
}

const browser = await chromium.launch({ channel: process.env.ORBIT_BROWSER || 'chrome' })
try {
  const page = await browser.newPage()
  const bake = async (name, settings) => {
    const url = await page.evaluate(planet, { tilt: Math.PI / 6, light: 0.045, grain: 19, ...settings })
    fs.writeFileSync(
      new URL('../src/shared/' + name + '.webp', import.meta.url),
      Buffer.from(url.split(',')[1], 'base64'),
    )
  }
  await bake('planet', {
    size: 864,
    weather: 0.96,
    colors: [
      [0, 20, 21, 39],
      [0.18, 31, 33, 56],
      [0.44, 52, 56, 100],
      [0.62, 96, 104, 184],
      [0.8, 175, 186, 231],
      [1, 252, 252, 255],
    ],
  })
  await bake('moon', {
    size: 156,
    weather: 0.17,
    colors: [
      [0, 36, 37, 69],
      [0.2, 46, 46, 121],
      [0.42, 73, 72, 178],
      [0.62, 114, 111, 232],
      [0.8, 179, 180, 250],
      [1, 251, 253, 255],
    ],
  })
} finally {
  await browser.close()
}
