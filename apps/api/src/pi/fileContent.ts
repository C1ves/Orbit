import { fileURLToPath } from 'node:url'
import { createCanvas } from '@napi-rs/canvas'
import { canPreview } from '@orbit/contracts'
import type { ImageContent } from '@earendil-works/pi-ai'
import { check, Problem } from '../db.ts'
import type { RawFile } from '../files/catalog.ts'
import { raster, previewBytes } from '../files/storage.ts'

type Position = { page?: number; line?: number; heading?: string; offset: number; visual?: boolean }
type Content = {
  text: string
  next: number | null
  page?: number
  pages?: number
  nextPage?: number | null
  line?: number
  throughLine?: number
  limits?: string
  image?: ImageContent
}
const imageSize = 1280
const image = (png: Buffer): ImageContent => ({
  type: 'image',
  mimeType: 'image/png',
  data: png.toString('base64'),
})
const noVision = '当前模型不支持识图，无法核对图中内容'

function chunk(text: string, start: number) {
  check(start <= text.length, 400, '已超出正文范围')
  let end = Math.min(start + 4000, text.length)
  if (end < text.length && /[\uD800-\uDBFF]/.test(text.charAt(end - 1))) end--
  return { text: text.slice(start, end), next: end < text.length ? end : null }
}

function readText(raw: string, at: Position): Content {
  const text = raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  let start = at.offset
  if (!start && at.heading) {
    const heading = at.heading
      .trim()
      .replace(/^#+\s*/, '')
      .toLowerCase()
    let located: number | undefined
    for (const m of text.matchAll(/^#{1,6}[ \t]+(.+)$/gm)) {
      if (m[1].trim().toLowerCase() !== heading) continue
      located = m.index
      break
    }
    check(located !== undefined, 404, '未找到该标题，请从文档开头查阅')
    start = located
  } else if (!start && at.line) {
    for (let n = 1; n < at.line; n++) {
      const next = text.indexOf('\n', start)
      check(next >= 0, 400, '已超出文本行数')
      start = next + 1
    }
  }
  const part = chunk(text, start)
  let line = 1
  for (let i = text.indexOf('\n'); i !== -1 && i < start; i = text.indexOf('\n', i + 1)) line++
  return { ...part, line, throughLine: line + part.text.replace(/\n$/, '').split('\n').length - 1 }
}

// Supply bytes and bundled data directories only. Document URLs and embedded
// links must never become fetch targets. Open just the requested PDF page.
async function readPdf(
  file: RawFile,
  at: Position,
  vision: boolean,
  signal: AbortSignal,
): Promise<Content> {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const root = new URL('../../', import.meta.resolve('pdfjs-dist/legacy/build/pdf.mjs'))
  // PDF.js checks for a trailing forward slash even on Windows.
  const local = (dir: string) => fileURLToPath(new URL(dir + '/', root)).replaceAll('\\', '/')
  const bytes = await previewBytes(file, signal)
  const loading = getDocument({
    data: new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength),
    cMapUrl: local('cmaps'),
    cMapPacked: true,
    standardFontDataUrl: local('standard_fonts'),
    wasmUrl: local('wasm'),
    enableXfa: false,
    useWorkerFetch: false,
    useSystemFonts: false,
    maxImageSize: 16000000,
    canvasMaxAreaInBytes: 64 * 1024 * 1024,
    verbosity: 0,
  })
  try {
    const pdf = await loading.promise
    signal.throwIfAborted()
    const page = at.page ?? 1
    check(page <= pdf.numPages, 400, '此 PDF 共 ' + pdf.numPages + ' 页')
    const selected = await pdf.getPage(page)
    const items = await selected.getTextContent()
    const text = items.items
      .map((item) => ('str' in item ? item.str + (item.hasEOL ? '\n' : '') : ''))
      .join('')
      // PDF.js may emit NUL for unmapped glyphs. Preserve word boundaries
      // without passing invalid text to the model or PostgreSQL.
      .replaceAll('\0', ' ')
      .trim()
    const result: Content = {
      ...chunk(text, at.offset),
      page,
      pages: pdf.numPages,
      nextPage: page < pdf.numPages ? page + 1 : null,
    }
    if (text && !at.visual) return result
    if (!vision) {
      result.limits = (text ? '' : '此页没有可提取的文字。') + noVision
      return result
    }
    signal.throwIfAborted()
    const bounds = selected.getViewport({ scale: 1 })
    const size = Math.max(bounds.width, bounds.height)
    check(Number.isFinite(size) && size > 0, 422, 'PDF 页面尺寸无效')
    const viewport = selected.getViewport({ scale: Math.min(2, imageSize / size) })
    const canvas = createCanvas(
      Math.max(1, Math.ceil(viewport.width)),
      Math.max(1, Math.ceil(viewport.height)),
    )
    const rendered = selected.render({
      canvas: null,
      viewport,
      canvasContext: canvas.getContext('2d') as unknown as CanvasRenderingContext2D,
    })
    const cancel = () => rendered.cancel()
    signal.addEventListener('abort', cancel, { once: true })
    try {
      await rendered.promise
      result.image = image(await canvas.encode('png'))
      return result
    } finally {
      signal.removeEventListener('abort', cancel)
    }
  } finally {
    await loading.destroy()
  }
}

export async function fileContent(
  file: RawFile,
  at: Position,
  vision: boolean,
  signal: AbortSignal,
): Promise<Content> {
  const unavailable = { text: '', next: null, limits: '仅能查阅文件信息，暂不支持解析此版本的正文' }
  if (!canPreview(file.kind, file.mime)) return unavailable
  try {
    signal.throwIfAborted()
    if (file.kind === 'pdf') return await readPdf(file, at, vision, signal)
    if (file.kind === 'text' || file.kind === 'markdown')
      return readText((await previewBytes(file, signal)).toString('utf8'), at)
    if (file.kind === 'image')
      return {
        text: '',
        next: null,
        ...(vision ? { image: image(await raster(file, imageSize, signal)) } : { limits: noVision }),
      }
    return unavailable
  } catch (error) {
    signal.throwIfAborted()
    if (error instanceof Problem) throw error
    throw new Problem(422, '无法读取这份文件，请检查原件、加密状态或改用其他版本')
  }
}
