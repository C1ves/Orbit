import { randomUUID, createHash } from 'node:crypto'
import { isUtf8 } from 'node:buffer'
import { constants, createWriteStream } from 'node:fs'
import { mkdir, rename, rm, lstat, readFile, realpath, open } from 'node:fs/promises'
import { pipeline } from 'node:stream/promises'
import { Transform } from 'node:stream'
import { resolve, join, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { FastifyReply, FastifyRequest } from 'fastify'
import { fileTypeFromFile } from 'file-type'
import { imageSizeFromFile } from 'image-size/fromFile'
import { createCanvas, loadImage } from '@napi-rs/canvas'
import {
  canPreview,
  defaultFileMiB,
  fileExtensions,
  extension,
  MiB,
  type FileKind,
} from '@orbit/contracts'
import { check, Problem, type DB, many, one } from '../db.ts'

const defaultUploadMiB = Math.min(
  512,
  Math.max(1, Math.floor(Number(process.env.ORBIT_FILE_MB) || defaultFileMiB)),
)
const configuredBytes = Number(process.env.ORBIT_PROJECT_MB) * MiB
const defaultQuota =
  Number.isSafeInteger(configuredBytes) && configuredBytes > 0
    ? Math.max(MiB, configuredBytes)
    : 5120 * MiB
export function projectQuota(limit: string | number | null) {
  return Math.max(defaultQuota, Number(limit ?? 0))
}
type Limits = { storage_limit: string | null; upload_limit_mib: string | null }
export function uploadLimits(row: Limits) {
  const quota = projectQuota(row.storage_limit)
  const ceiling = Math.floor(quota / MiB)
  return {
    quota,
    defaultUploadMiB: Math.min(ceiling, defaultUploadMiB),
    uploadLimitMiB:
      row.upload_limit_mib == null ? null : Math.min(ceiling, Number(row.upload_limit_mib)),
  }
}
export function uploadBytes(row: Limits) {
  const { uploadLimitMiB, defaultUploadMiB } = uploadLimits(row)
  return (uploadLimitMiB ?? defaultUploadMiB) * MiB
}
export async function projectLimits(db: DB, p: number) {
  return one(
    db,
    'SELECT storage_limit, upload_limit_mib FROM projects WHERE id=$1 AND deleted_at IS NULL',
    [p],
  )
}
export async function maxFileBytes(db: DB, p: number) {
  return uploadBytes(await projectLimits(db, p))
}
const webRoot = resolve(fileURLToPath(new URL('../../../web/', import.meta.url)))
function outsideWeb(dir: string, web: string) {
  check(
    !(dir + sep).toLowerCase().startsWith((web + sep).toLowerCase()),
    500,
    '文件存储目录不能放在前端目录内',
  )
}
let root: string
export async function prepareStorage() {
  const dir = resolve(process.env.ORBIT_UPLOADS || '.local/uploads')
  outsideWeb(dir, webRoot)
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const actual = await realpath(dir)
  outsideWeb(actual, await realpath(webRoot))
  root = actual
}
export const storedPath = (id: string) => {
  check(/^[a-f0-9-]{36}$/.test(id), 500, '无效的存储标识')
  return join(root, id)
}
export function filename(name: string) {
  const normalized = name.normalize('NFC').trim()
  check(
    normalized.length > 0 &&
      !/[\uD800-\uDFFF]/u.test(normalized) &&
      normalized.length <= 180 &&
      normalized !== '.' &&
      !/[\x00-\x1f\x7f/\\:*?"<>|\u202a-\u202e\u2066-\u2069]/.test(normalized) &&
      !normalized.endsWith('.'),
    400,
    '请使用 1–180 个字符的有效名称',
  )
  return normalized
}
export function kindOf(name: string) {
  const ext = extension(name)
  const kind = Object.entries(fileExtensions).find(([, values]) =>
    (values as readonly string[]).includes(ext),
  )?.[0]
  return (kind ?? 'other') as Exclude<FileKind, 'folder'>
}
export type Stored = { storage: string; mime: string; bytes: number; digest: string }
const binary = 'application/octet-stream'
// The only trusted input to a disk read is a server-generated storage ID.
// Open the same regular file we inspected, even if a volume is poorly restored.
async function openStored(row: Stored) {
  const path = storedPath(row.storage)
  const info = await lstat(path).catch(() => undefined)
  check(info && info.isFile() && info.size === row.bytes && info.nlink === 1, 410, '原文件暂时不可用')
  const file = await open(
    path,
    constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0),
  ).catch(() => undefined)
  check(file, 410, '原文件暂时不可用')
  try {
    const actual = await file.stat()
    check(
      actual.isFile() &&
        actual.ino === info.ino &&
        actual.dev === info.dev &&
        actual.size === row.bytes &&
        actual.nlink === 1,
      410,
      '原文件暂时不可用',
    )
    return file
  } catch (error) {
    await file.close()
    throw error
  }
}
// Parsers only receive bytes from the checked descriptor, never a filesystem
// path or a URL. Integrity failures cannot silently become a different preview.
export async function previewBytes(row: Stored, signal?: AbortSignal) {
  check(row.bytes <= 64 * MiB, 413, '此版本较大，请下载原件')
  const file = await openStored(row)
  try {
    const data = await file.readFile({ signal })
    check(
      data.length === row.bytes && createHash('sha256').update(data).digest('hex') === row.digest,
      410,
      '文件校验失败，请联系项目管理员',
    )
    return data
  } finally {
    await file.close()
  }
}
// Never trust multipart Content-Type. A failed probe disables readers for this
// revision only, without rejecting the upload or changing previous revisions.
async function previewMime(path: string, name: string, bytes: number) {
  const kind = kindOf(name)
  if (kind === 'other' || kind === 'archive' || kind === 'office') return binary
  if (kind === 'image' && bytes > 32 * MiB) return binary
  if (kind === 'markdown' || kind === 'text') {
    if (bytes > 4 * MiB) return binary
    const raw = await readFile(path)
    return !raw.includes(0) && isUtf8(raw) ? 'text/plain' : binary
  }
  const ext = extension(name)
  const type = await fileTypeFromFile(path, {
    maxBufferSize: MiB,
    signal: AbortSignal.timeout(2500),
  }).catch(() => undefined)
  const allowed: Record<string, string[]> = {
    jpeg: ['jpg'],
    mp3: ['mp3', 'mp2'],
    ogg: ['oga', 'ogg', 'opus'],
    m4a: ['m4a', 'mp4'],
  }
  if (!type || !(allowed[ext] || [ext]).includes(type.ext) || !canPreview(kind, type.mime)) return binary
  if (kind === 'image') {
    const size = await imageSizeFromFile(path).catch(() => undefined)
    if (!size?.width || !size.height || size.width * size.height > 32_000_000) return binary
  }
  return type.mime
}

export async function receive(req: FastifyRequest, db: DB, p: number) {
  check(req.isMultipart(), 415, '请选择文件')
  const maxBytes = await maxFileBytes(db, p)
  check(Number(req.headers['content-length'] || 0) <= maxBytes + 65536, 413, '上传文件过大')
  const storage = randomUUID(),
    final = storedPath(storage),
    temp = final + '.part'
  try {
    let name = '',
      bytes = 0
    const hash = createHash('sha256')
    for await (const item of req.parts({ limits: { fileSize: maxBytes + 1 } })) {
      check(item.type === 'file' && item.fieldname === 'file' && !name, 400, '每次只能上传一个文件')
      name = filename(item.filename)
      await pipeline(
        item.file,
        new Transform({
          transform(chunk, _, next) {
            bytes += chunk.length
            hash.update(chunk)
            next(null, chunk)
          },
        }),
        createWriteStream(temp, { flags: 'wx', mode: 0o600 }),
      )
      check(!item.file.truncated && bytes <= maxBytes, 413, '单个文件不能超过 ' + maxBytes / MiB + ' MB')
    }
    check(name && !req.raw.aborted && req.raw.complete !== false, 400, '上传未完成')
    const mime = await previewMime(temp, name, bytes)
    const blob: Stored = { storage, bytes, mime, digest: hash.digest('hex') }
    return { name, blob, commit: () => rename(temp, final), cancel: () => rm(temp, { force: true }) }
  } catch (e) {
    await rm(temp, { force: true })
    if (e instanceof Problem) throw e
    const code = (e as NodeJS.ErrnoException).code
    if (code === 'ENOSPC') throw new Problem(507, '服务器空间不足')
    if (code?.startsWith('FST_')) throw new Problem(413, '上传超出大小或数量限制')
    throw new Problem(400, '文件接收失败，请重试')
  }
}

export async function collect(db: DB) {
  // A project can span many batches. Advance even past locked files so one
  // failed unlink cannot starve the rest or cause a tight retry loop.
  let after: string | null = null
  for (;;) {
    const rows = await many(
      db,
      'SELECT storage FROM file_cleanup WHERE $1::uuid IS NULL OR storage>$1 ORDER BY storage LIMIT 500',
      after,
    )
    const removed: string[] = []
    for (const { storage } of rows) {
      try {
        await rm(storedPath(storage), { force: true })
        removed.push(storage)
      } catch {
        console.warn('文件清理未完成，下次清理时重试')
      }
    }
    if (removed.length)
      await db.query('DELETE FROM file_cleanup WHERE storage=ANY($1::uuid[])', [removed])
    if (rows.length < 500) return
    after = rows[rows.length - 1].storage
  }
}

export async function raster(file: Stored, max: number, signal?: AbortSignal) {
  const image = await loadImage(await previewBytes(file, signal)).catch(() => undefined)
  check(
    image && image.width > 0 && image.height > 0 && image.width * image.height <= 32_000_000,
    422,
    '图片无法预览，请下载原件',
  )
  const ratio = Math.min(1, max / Math.max(image.width, image.height))
  const canvas = createCanvas(
    Math.max(1, Math.round(image.width * ratio)),
    Math.max(1, Math.round(image.height * ratio)),
  )
  canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height)
  return canvas.toBuffer('image/png')
}

export function rangeOf(header: string, length: number) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim())
  if (!match || !length || (!match[1] && !match[2])) return
  const start = match[1] ? Number(match[1]) : Math.max(0, length - Number(match[2]))
  const end = match[1] && match[2] ? Math.min(Number(match[2]), length - 1) : length - 1
  if (Number.isSafeInteger(start) && start >= 0 && start <= end && start < length) return { start, end }
}

export async function sendBytes(
  req: FastifyRequest,
  reply: FastifyReply,
  row: Stored & { name: string; kind: FileKind; version: number },
  mode: 'preview' | 'download' | 'thumb',
) {
  const previewable = canPreview(row.kind, row.mime)
  const download = mode === 'download' || !previewable
  const encoded = encodeURIComponent(row.name).replace(
    /['()*]/g,
    (c) => '%' + c.charCodeAt(0).toString(16),
  )
  reply
    .header('X-Content-Type-Options', 'nosniff')
    .header('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'; sandbox")
    .header('X-Frame-Options', 'DENY')
    .header('Cross-Origin-Resource-Policy', 'same-origin')
  if (mode === 'thumb') {
    check(previewable && row.kind === 'image', 415, '此文件没有缩略图')
    return reply.type('image/png').send(await raster(row, 420))
  }
  const header = req.headers.range
  const range = header ? rangeOf(header, row.bytes) : undefined
  if (header && !range)
    return reply
      .code(416)
      .header('Content-Range', 'bytes */' + row.bytes)
      .send()
  const file = await openStored(row)
  reply
    .header('X-Orbit-Version', String(row.version))
    .header('X-Orbit-SHA256', row.digest)
    .header(
      'Content-Disposition',
      (download ? 'attachment' : 'inline') + "; filename*=UTF-8''" + encoded,
    )
    .header('Accept-Ranges', 'bytes')
    .type(download ? binary : row.mime)
  if (range) {
    const { start, end } = range
    reply
      .code(206)
      .header('Content-Range', `bytes ${start}-${end}/${row.bytes}`)
      .header('Content-Length', end - start + 1)
    return reply.send(file.createReadStream(range))
  }
  reply.header('Content-Length', row.bytes)
  return reply.send(file.createReadStream())
}
