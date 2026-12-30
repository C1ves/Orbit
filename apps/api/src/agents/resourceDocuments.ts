import { createHash } from 'node:crypto'
import * as Y from 'yjs'
import { z } from 'zod'
import { id, name } from '../context.ts'
import { check, many, one } from '../db.ts'
import { insertResource } from '../projects.ts'
import { page } from '../search.ts'
import { readSnapshot } from '../sources.ts'
import { Conflict, type Endpoint, type Operation } from './endpoint.ts'
import { exampleLink, pagination, visibleText, objectLink } from './resourceUtils.ts'

const readQuery = z.strictObject({
  ...pagination,
  history: z.enum(['true', 'false']).default('false'),
  version: z.coerce.number().pipe(id).optional().describe('历史版本 ID，从 history=true 的索引取得'),
  size: z.coerce
    .number()
    .int()
    .min(2)
    .max(12000)
    .default(4000)
    .describe('正文片段字符数。分页沿用响应 next 作为 offset'),
})
const createBody = z.strictObject({
  name: name.regex(/^[^\x00-\x1f\x7f]+$/),
  content: z
    .string()
    .min(1)
    .max(200000)
    .regex(/^[^\x00]+$/),
  source: z
    .strictObject({
      resource: id,
      revision: z.number().int().nonnegative(),
      base: z.string().regex(/^[a-f0-9]{64}$/),
    })
    .optional()
    .describe('提议修订时传原文 ID 及当前正文响应的 revision 和 base，生成独立文档'),
})
const fingerprint = (doc: Y.Doc) => createHash('sha256').update(Y.encodeStateAsUpdate(doc)).digest('hex')

async function getDocument(op: Operation) {
  const { resource } = op.params
  const { version, history, offset, size, limit }: z.infer<typeof readQuery> = op.query
  const row = await one(
    op.c,
    `SELECT public_id AS "publicId",name,revision,CASE WHEN $3 THEN snapshot END AS snapshot FROM resources WHERE project=$1 AND id=$2 AND kind='doc'`,
    [op.p, resource, !version && history === 'false'],
  )
  const meta = {
    id: resource,
    name: visibleText(op, row.name),
    revision: row.revision,
    link: objectLink(op, 'doc', resource, row.publicId),
  }
  if (history === 'true') {
    check(!version, 400, '历史版本索引与正文请分别读取')
    const records = await many(
      op.c,
      "SELECT id,captured,kind,title,authors,agent,kind<>'edit' OR captured<=now()-interval '90 seconds' OR id<max(id) OVER() AS stable FROM document_versions WHERE resource=$1 ORDER BY id DESC",
      resource,
    )
    const result = page(records, offset, limit)
    return {
      ...meta,
      ...result,
      items: result.items.map((item) => ({
        versionId: item.id,
        stable: item.stable,
        authors: item.authors,
        agent: item.agent,
        captured: item.captured,
        kind: item.kind,
        title: item.title ? visibleText(op, item.title) : null,
      })),
    }
  }
  const selected = version
    ? await one(op.c, 'SELECT snapshot,captured FROM document_versions WHERE resource=$1 AND id=$2', [
        resource,
        version,
      ])
    : row
  const active = version ? undefined : op.live(op.p + ':' + resource)
  return readSnapshot(active, selected.snapshot, (doc) => {
    const value = visibleText(op, doc.getText('source').toString())
    check(
      offset <= value.length && !/[\uDC00-\uDFFF]/.test(value.charAt(offset)),
      400,
      '正文位置无效，请使用上次读取的 next',
    )
    let end = Math.min(offset + size, value.length)
    if (end < value.length && /[\uD800-\uDBFF]/.test(value.charAt(end - 1))) end--
    return {
      ...meta,
      versionId: version ?? null,
      versionLink: version ? meta.link + '?version=' + version : undefined,
      captured: selected.captured,
      base: version ? undefined : fingerprint(doc),
      content: value.slice(offset, end),
      offset,
      total: value.length,
      next: end < value.length ? end : null,
    }
  })
}

async function proposal(op: Operation, verifyVersion: boolean) {
  const { source }: z.infer<typeof createBody> = op.body
  if (!source) return
  check(
    op.scopes.has('documents:read') && op.scopes.has('documents:propose'),
    403,
    '检查修订提案需原文读取与提议权限',
  )
  const row = await one(
    op.c,
    "SELECT revision,snapshot FROM resources WHERE project=$1 AND id=$2 AND kind='doc'",
    [op.p, source.resource],
  )
  if (!verifyVersion) return
  // The shared room can be ahead of PostgreSQL. Check its exact snapshot,
  // then insert a new independent document, never apply a patch to the room.
  const key = op.p + ':' + source.resource
  const base = readSnapshot(op.live(key), row.snapshot, fingerprint)
  if (row.revision !== source.revision || base !== source.base)
    throw new Conflict('原文已更新，请重新读取后提交提案', row.revision, '/documents/' + source.resource)
  return source
}

const createDocument: Endpoint = {
  method: 'POST',
  path: '/documents',
  operationId: 'createDocument',
  summary:
    '新建 Markdown 文档。有 source 时需额外授权 documents:read 和 documents:propose，单独创建修订提案并保留原文。',
  scopes: ['documents:create'],
  body: createBody,
  example: {
    id: 18,
    name: '活动方案修订建议',
    versionId: 86,
    revision: 0,
    source: { resource: 9, revision: 7 },
    versionLink: exampleLink('doc/18?version=86'),
    link: exampleLink('doc/18'),
  },
  async replay(op, result) {
    await proposal(op, false)
    await one(
      op.c,
      "SELECT r.id FROM resources r JOIN document_versions v ON v.resource=r.id WHERE r.project=$1 AND r.id=$2 AND r.kind='doc' AND r.agent=$3 AND v.id=$4 AND v.agent=$3 AND v.kind='initial'",
      [op.p, result.id, op.agent, result.versionId],
    )
  },
  async run(op) {
    const { name, content }: z.infer<typeof createBody> = op.body
    const original = await proposal(op, true)
    // Only validated integers go into generated Markdown. No user-controlled
    // title, origin or external target can be injected into the source label.
    const prefix = original
      ? '> 修订提案 · [查看原文](#/' +
        op.p +
        '/doc/' +
        original.resource +
        ') · 修订 ' +
        original.revision +
        '\n\n'
      : ''
    const result = await insertResource(op.c, op.p, op.uid, {
      kind: 'doc',
      name,
      content: prefix + content,
    })
    const initial = await one(
      op.c,
      `SELECT v.id,r.public_id AS "publicId" FROM document_versions v JOIN resources r ON r.id=v.resource WHERE v.resource=$1 AND r.project=$2 AND v.kind='initial'`,
      [result.id, op.p],
    )
    // A collaborator may type during the insert while the room is still
    // ahead of storage. Roll the proposal back if its source has changed.
    if (original) await proposal(op, true)
    const link = objectLink(op, 'doc', result.id, initial.publicId)
    return {
      id: result.id,
      versionId: initial.id,
      name: visibleText(op, name),
      revision: 0,
      link,
      versionLink: link + '?version=' + initial.id,
      source: original ? { resource: original.resource, revision: original.revision } : undefined,
    }
  },
}

export const documentResources: Endpoint[] = [
  {
    method: 'GET',
    path: '/documents/:resource',
    operationId: 'getDocument',
    summary:
      '读取当前 Markdown 与版本校验值。history=true 获取版本索引，version 指定历史 versionId，offset 沿用 next。stable=false 代表自动保存尚可合并。',
    scopes: ['documents:read'],
    query: readQuery,
    example: {
      id: 18,
      name: '活动方案',
      revision: 7,
      versionId: null,
      base: '0'.repeat(64),
      content: '# 活动安排',
      offset: 0,
      total: 6,
      next: null,
      link: exampleLink('doc/18'),
    },
    run: getDocument,
  },
  createDocument,
]
