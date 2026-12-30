import { z } from 'zod'
import { canPreview } from '@orbit/contracts'
import { id } from '../context.ts'
import { check, one } from '../db.ts'
import { publish } from '../files/index.ts'
import { activeEntry, fileBytes, revisions, type RawFile } from '../files/catalog.ts'
import { page } from '../search.ts'
import { Conflict, type Endpoint, type Operation } from './endpoint.ts'
import { exampleLink, pagination, placeLink, visibleText } from './resourceUtils.ts'

const positive = z.coerce.number().pipe(id)
const textQuery = z.strictObject({
  page: positive.optional(),
  line: positive.optional(),
  heading: z.string().trim().min(1).max(300).optional(),
  offset: pagination.offset,
})
const versionPath = '/files/:file/versions/:version'
const sample = {
  id: 31,
  versionId: 104,
  number: 2,
  link: exampleLink('files?file=31&v=104'),
}
function metadata(op: Operation, raw: RawFile) {
  return {
    id: raw.id,
    name: raw.name,
    kind: raw.kind,
    mime: raw.mime,
    bytes: raw.bytes,
    versionId: raw.version,
    number: raw.number,
    link: placeLink(op, { file: raw.id, version: raw.version }, raw.publicId),
  }
}
const describeFile: Endpoint = {
  method: 'GET',
  path: '/files/:file',
  operationId: 'getFile',
  summary: '共享文件当前版本与历史索引。versionId 用于内容和发布请求；number 仅为显示版号。',
  scopes: ['files:read'],
  query: z.strictObject(pagination),
  example: {
    ...sample,
    name: '活动方案.pdf',
    kind: 'pdf',
    mime: 'application/pdf',
    bytes: 1500,
    total: 1,
    items: [
      { versionId: 104, number: 2, bytes: 1500, current: true, conflict: false, link: sample.link },
    ],
    next: null,
  },
  async run(op) {
    const { c, p, params, query } = op
    const file = params.file
    const current = await fileBytes(c, p, file)
    const result = page(await revisions(c, p, file), query.offset, query.limit)
    return {
      ...metadata(op, current),
      ...result,
      items: result.items.map((entry) => ({
        versionId: entry.id,
        number: entry.number,
        created: entry.created,
        bytes: entry.bytes,
        current: entry.id === current.version,
        conflict: entry.conflict,
        link: placeLink(op, { file, version: entry.id }, current.publicId),
      })),
    }
  },
}
const getText: Endpoint = {
  method: 'GET',
  path: versionPath + '/text',
  operationId: 'getFileText',
  summary:
    '读取指定版本的 UTF-8 文本、Markdown 或 PDF 文字。按页、行、标题定位，next 为同页后续 offset。',
  scopes: ['files:read'],
  query: textQuery,
  example: {
    ...sample,
    name: '活动方案.pdf',
    kind: 'pdf',
    bytes: 1500,
    mime: 'application/pdf',
    page: 2,
    pages: 2,
    text: '上午签到',
    next: null,
    nextPage: null,
    link: sample.link + '&page=2',
  },
  async run(op) {
    const { file, version } = op.params
    const at: z.infer<typeof textQuery> = op.query
    const raw = await fileBytes(op.c, op.p, file, version)
    const pdf = raw.kind === 'pdf'
    check(
      canPreview(raw.kind, raw.mime) && (pdf || raw.kind === 'markdown' || raw.kind === 'text'),
      415,
      '此版本不支持提取文字，请下载原件',
    )
    check(!at.page || pdf, 400, '仅 PDF 可按页读取')
    check(!at.line || !pdf, 400, '仅文本可按行读取')
    check(!at.heading || raw.kind === 'markdown', 400, '仅 Markdown 可按标题读取')
    check(!at.line || !at.heading, 400, '行号和标题请选择其一')
    const { fileContent } = await import('../pi/fileContent.ts')
    // Text extraction uses the same local reader as preview tools. Never
    // render images, contact a model, or load links embedded in a document.
    const signal = AbortSignal.timeout(10000)
    const part = await fileContent(raw, at, false, signal)
    check(!signal.aborted, 503, '文件读取超时，请稍后重试')
    return {
      ...metadata(op, raw),
      text: visibleText(op, part.text),
      next: part.next,
      page: part.page,
      pages: part.pages,
      nextPage: part.nextPage,
      line: part.line,
      throughLine: part.throughLine,
      limits: part.limits ? '此页没有可提取的文字，可下载原件核对' : undefined,
      link: placeLink(op, { file, version, page: part.page, line: part.line }, raw.publicId),
    }
  },
}
const download: Endpoint = {
  method: 'GET',
  path: versionPath,
  operationId: 'downloadFileVersion',
  summary: '按稳定版本 ID 下载原件，支持单段 Range 请求。',
  scopes: ['files:read'],
  download: true,
  example: null,
  run: ({ c, p, params }) => fileBytes(c, p, params.file, params.version),
}

async function editable(op: Operation) {
  const entry = await activeEntry(op.c, op.p, op.params.file)
  check(entry.kind !== 'folder')
  check(entry.owner === op.uid || op.project.manage, 403, '只有上传者或项目管理员可以发布新版')
  return entry
}
async function upload(op: Operation) {
  const { c, p, uid, project, params, query, incoming } = op
  check(incoming, 400, '请上传文件')
  const target = params.file ? await editable(op) : undefined
  // Web uploads can preserve conflicting drafts. An Agent's strict version
  // precondition must fail before publish, never persist a conflict branch.
  if (target && target.version !== query.base)
    throw new Conflict('已有新版本，请重新核对', target.version, '/files/' + params.file)
  const result = await publish(
    c,
    p,
    uid,
    project.manage,
    incoming,
    params.file
      ? { mode: 'update', target: params.file, base: query.base }
      : { mode: 'new', parent: query.parent },
  )
  check(!result.conflict, 409, '已有新版本，请重新核对')
  const { publicId } = target ?? (await activeEntry(c, p, result.id))
  return {
    id: result.id,
    versionId: result.version,
    number: result.number,
    link: placeLink(op, { file: result.id, version: result.version }, publicId),
  }
}

async function replay(op: Operation, result: { id: number; versionId: number }) {
  if (op.params.file) await editable(op)
  // A write receipt does not grant general file access. Revalidate its
  // concrete edition and original identity even when files:read was absent.
  await one(
    op.c,
    'SELECT 1 FROM project_files f JOIN file_versions v ON f.id=v.file WHERE f.project=$1 AND f.id=$2 AND f.trashed IS NULL AND v.id=$3 AND v.author=$4 AND v.agent=$5',
    [op.p, result.id, result.versionId, op.uid, op.agent],
  )
}

export const fileResources: Endpoint[] = [
  describeFile,
  getText,
  download,
  {
    method: 'POST',
    path: '/files',
    operationId: 'uploadFile',
    summary: '以 multipart/form-data 的 file 字段上传一个新文件。同名时返回冲突。',
    scopes: ['files:upload'],
    multipart: true,
    query: z.strictObject({ parent: positive.optional() }),
    example: sample,
    run: upload,
    replay,
  },
  {
    method: 'POST',
    path: '/files/:file/versions',
    operationId: 'publishFileVersion',
    summary: '发布授权文件的新版。base 填当前 versionId，冲突需重新核对。',
    scopes: ['files:read', 'files:revise'],
    multipart: true,
    query: z.strictObject({ base: positive }),
    example: sample,
    run: upload,
    replay,
  },
]
