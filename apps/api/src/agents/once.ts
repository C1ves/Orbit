import { check, digest, many } from '../db.ts'
import { audit } from '../security/audit.ts'
import type { Operation, Endpoint } from './endpoint.ts'

function canonical(input: unknown): string {
  if (Array.isArray(input)) return '[' + input.map(canonical).join(',') + ']'
  if (!input || typeof input !== 'object') return JSON.stringify(input) ?? 'null'
  return (
    '{' +
    Object.entries(input)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, value]) => JSON.stringify(key) + ':' + canonical(value))
      .join(',') +
    '}'
  )
}
export function actionKey(header: unknown) {
  check(
    typeof header === 'string' && /^[\x21-\x7e]{1,128}$/.test(header),
    400,
    '写请求需要 1 至 128 个可见 ASCII 字符的 Idempotency-Key',
  )
  return digest(header)
}

// Receipts outlive hostname and port changes. Rebase only server-generated
// web links, keeping the stored snapshot, version anchors and user text intact.
function replayAt(result: Record<string, unknown>, site: string) {
  const copy = { ...result }
  for (const key of ['link', 'versionLink']) {
    const href = result[key]
    if (typeof href !== 'string') continue
    const url = URL.parse(href)
    if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password) continue
    if (!url.pathname.startsWith('/p/') && !(url.pathname === '/' && url.hash.startsWith('#/'))) continue
    copy[key] = site + url.pathname + url.search + url.hash
  }
  return copy
}

export async function execute(
  endpoint: Endpoint,
  op: Operation,
  keyHash: string,
  requestId: string,
  site: string,
) {
  const { c, p, uid, agent, incoming } = op
  const operation = endpoint.operationId + ':' + canonical(op.params)
  const key = [p, uid, agent, operation, keyHash]
  const hash = digest(
    canonical([op.query, op.body, incoming && { name: incoming.name, digest: incoming.blob.digest }]),
  )
  const [prior] = await many(
    c,
    `SELECT digest,result,created>now()-interval '30 days' AS recent FROM agent_operations
   WHERE project=$1 AND uid=$2 AND agent=$3 AND operation=$4 AND key_hash=$5`,
    ...key,
  )
  if (prior) {
    check(prior.digest === hash, 409, '此幂等键已用于不同内容')
    check(prior.recent, 409, '幂等回执已过期，请核对当前状态')
    await endpoint.replay?.(op, prior.result)
    return { replay: true, result: replayAt(prior.result, site) }
  }
  const result = await endpoint.run(op)
  await c.query(
    'INSERT INTO agent_operations(project,uid,agent,operation,key_hash,digest,result) VALUES($1,$2,$3,$4,$5,$6,$7)',
    [...key, hash, result],
  )
  await audit(c, {
    actor: uid,
    action: endpoint.operationId,
    source: 'agent',
    entity: 'agent',
    target: agent,
    requestId,
    details: { project: p, ...op.params },
  })
  return { replay: false, result }
}
