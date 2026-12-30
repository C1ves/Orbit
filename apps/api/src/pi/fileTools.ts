import { z } from 'zod'
import { id } from '../context.ts'
import { check, type DB } from '../db.ts'
import { fileBytes, revisions } from '../files/catalog.ts'
import { page } from '../search.ts'
import type { FileContext } from './fileAccess.ts'
import { fileContent } from './fileContent.ts'
import type { TurnSources } from './taskFacts.ts'

const offset = z.number().int().nonnegative().default(0)
export const fileSearchQuery = z.strictObject({
  query: z.string().trim().max(180).default(''),
  offset,
})
export const fileReadQuery = z.strictObject({
  file: id,
  version: id.optional().describe('稳定的版本 ID，来自检索或版本列表的 version；不是 vN 的 N'),
  page: id.optional(),
  line: id.optional(),
  heading: z.string().trim().min(1).max(300).optional(),
  history: z.boolean().optional(),
  visual: z.boolean().optional(),
  offset,
})

export function searchFiles(files: FileContext, query: z.infer<typeof fileSearchQuery>) {
  const name = query.query.toLowerCase()
  const result = page(
    Array.from(files.view.byId.values())
      .filter((entry) => entry.name.toLowerCase().includes(name))
      .flatMap(files.view.describe),
    query.offset,
    20,
  )
  for (const item of result.items) files.remember(item)
  return result
}

export async function readFileTool(
  db: DB,
  p: number,
  files: FileContext,
  facts: TurnSources,
  query: z.infer<typeof fileReadQuery>,
  signal: AbortSignal,
) {
  const { file, version } = query
  const { byId, full, describe, covers, direct } = files.view
  const entry = byId.get(file)
  const editions = entry ? describe(entry) : []
  check(
    entry && editions.length && (!version || covers({ file, version })),
    403,
    '文件或版本不在本轮授权范围内',
  )
  const limited = !full.has(file)
  if (query.history) {
    const rows = await revisions(db, p, file)
    const result = page(
      rows
        .filter((r) => covers({ file, version: r.id }))
        .map((r) => ({
          file,
          version: r.id,
          number: r.number,
          label: 'v' + r.number,
          created: r.created,
          bytes: r.bytes,
          current: limited ? undefined : r.id === entry.version,
          conflict: r.conflict,
        })),
      query.offset,
      20,
    )
    for (const item of result.items) files.remember(item)
    return { value: { file, name: entry.name, pinned: limited, ...result } }
  }

  const raw = await fileBytes(db, p, file, version ?? (limited ? editions[0].version : undefined))
  const edition = { file, version: raw.version }
  check(covers(edition), 403, '文件或版本不在本轮授权范围内')
  const anchor = direct.find((g) => g.file === file && (!g.version || g.version === raw.version))
  const position = { ...query, page: query.page ?? anchor?.page, line: query.line ?? anchor?.line }
  check(!position.page || raw.kind === 'pdf', 400, '仅 PDF 可按页读取')
  check(!position.line || raw.kind === 'markdown' || raw.kind === 'text', 400, '仅文本可按行读取')
  check(!position.heading || raw.kind === 'markdown', 400, '仅 Markdown 支持标题定位')
  const { image, ...part } = await fileContent(raw, position, files.vision, signal)
  signal.throwIfAborted()
  files.remember(edition)
  // Only a page, text segment or image actually read is evidence. A search
  // result or an unsupported file type is not evidence of the file's contents.
  if (part.text || image)
    facts.add({
      kind: 'file',
      id: file,
      name: raw.name,
      revision: raw.version,
      file: { ...edition, page: part.page, line: part.line },
      fileNumber: raw.number,
      snippet: part.text,
    })
  return {
    value: {
      ...edition,
      name: raw.name,
      kind: raw.kind,
      number: raw.number,
      label: 'v' + raw.number,
      bytes: raw.bytes,
      pinned: limited,
      current: limited ? undefined : raw.current === raw.version,
      ...part,
      imageAttached: !!image,
    },
    image,
  }
}
