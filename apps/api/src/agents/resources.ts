import { z } from 'zod'
import { many } from '../db.ts'
import { page, searchWithKeys } from '../search.ts'
import type { Endpoint } from './endpoint.ts'
import { documentResources } from './resourceDocuments.ts'
import { getCanvas } from './resourceCanvas.ts'
import { fileResources } from './resourceFiles.ts'
import { exampleLink, pagination, visibleText, placeLink, objectLink } from './resourceUtils.ts'

const searchQuery = z.strictObject({
  q: z.string().trim().max(180).default(''),
  kind: z.enum(['all', 'task', 'doc', 'canvas', 'file', 'folder']).default('all'),
  ...pagination,
})
const findResources: Endpoint = {
  method: 'GET',
  path: '/search',
  operationId: 'searchResources',
  summary: '按范围检索任务、文档段落、白板文字及共享文件名。next 为下次 offset。',
  scopes: ['tasks:read'],
  query: searchQuery,
  example: {
    items: [
      {
        kind: 'task',
        id: 41,
        num: 12,
        name: '制作签到页',
        revision: 2,
        snippet: '核对当日安排',
        link: exampleLink('board?task=41'),
      },
    ],
    total: 1,
    next: null,
  },
  async run(op) {
    const { c, live, p, scopes, link } = op
    const { q, kind, offset, limit }: z.infer<typeof searchQuery> = op.query
    const accepts = (type: string) => kind === 'all' || kind === type
    const filter = {
      tasks: accepts('task'),
      doc: accepts('doc') && scopes.has('documents:read'),
      canvas: accepts('canvas') && scopes.has('canvases:read'),
    }
    const hits = await searchWithKeys(c, live, p, q, undefined, filter, (text) => visibleText(op, text))
    const results = hits.map((hit) => ({
      kind: hit.kind,
      id: hit.id,
      name: hit.name,
      num: hit.num,
      revision: hit.revision,
      snippet: hit.snippet,
      source: hit.source,
      link:
        hit.kind === 'task'
          ? link('board?task=' + hit.id, { task: hit.publicId })
          : objectLink(op, hit.kind, hit.id, hit.publicId, hit.source),
    }))
    const entries =
      scopes.has('files:read') && (accepts('file') || accepts('folder'))
        ? await many(
            c,
            `SELECT f.id,f.public_id AS "publicId",f.name,f.kind,f.current_version AS version,v.number FROM project_files f LEFT JOIN file_versions v ON v.file=f.id AND v.id=f.current_version WHERE f.project=$1 AND f.trashed IS NULL AND strpos(lower(f.name),lower($2))>0 AND ($3='all' OR ($3='folder')=(f.kind='folder')) ORDER BY f.updated DESC,f.id DESC`,
            p,
            q,
            kind,
          )
        : []
    const files = entries.map((entry) =>
      entry.kind === 'folder'
        ? {
            kind: 'folder',
            id: entry.id,
            name: entry.name,
            link: link('files/' + entry.id, { folder: entry.publicId }),
          }
        : {
            kind: 'file',
            id: entry.id,
            name: entry.name,
            versionId: entry.version,
            number: entry.number,
            link: placeLink(op, { file: entry.id, version: entry.version }, entry.publicId),
          },
    )
    return page([...results, ...files], offset, limit)
  },
}
export const resources: Endpoint[] = [findResources, ...documentResources, getCanvas, ...fileResources]
