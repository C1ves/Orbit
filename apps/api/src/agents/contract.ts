import { readFile } from 'node:fs/promises'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { agentPresets, agentScopes, defaultFileMiB, MiB } from '@orbit/contracts'
import type { Endpoint } from './endpoint.ts'
import { responses } from './responses.ts'
import { exampleLink } from './resourceUtils.ts'

const { version } = JSON.parse(
  await readFile(new URL('../../../../package.json', import.meta.url), 'utf8'),
)
const origin = 'https://orbit.example'
const api = origin + '/api/v1/projects/9'
const project = {
  id: 9,
  name: '开放日',
  role: 'member',
  archived: false,
  maxFileBytes: defaultFileMiB * MiB,
  link: exampleLink('board'),
  api,
}
const links = {
  inbox: api + '/inbox',
  changes: api + '/changes',
  search: api + '/search',
  openapi: origin + '/openapi.json',
  guide: origin + '/AGENT.md',
}
type Spec = Omit<Endpoint, 'run' | 'replay'>
export const discovery: Spec[] = [
  {
    method: 'GET',
    path: '/me',
    operationId: 'identifyAgent',
    summary: '验证委托人、Agent、当前项目及实际可用范围。',
    scopes: [],
    example: {
      user: { id: 7, name: 'lin_07' },
      agent: { id: 3, name: '开发助手', preset: 'work' },
      project,
      scopes: agentPresets.work,
      expires: '2030-01-08T00:00:00Z',
      links,
    },
  },
  {
    method: 'GET',
    path: '/projects',
    operationId: 'listProjects',
    summary: '只列出本份授权绑定的项目。',
    scopes: [],
    example: { items: [project], links },
  },
]

export const statusCodes: Record<number, string> = {
  400: 'INVALID_REQUEST',
  401: 'INVALID_CREDENTIALS',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  409: 'CONFLICT',
  413: 'TOO_LARGE',
  415: 'UNSUPPORTED_MEDIA',
  416: 'INVALID_RANGE',
  429: 'RATE_LIMITED',
  503: 'TEMPORARILY_UNAVAILABLE',
  507: 'STORAGE_FULL',
}
const messages: Record<number, string> = {
  400: '检查字段、幂等键或互斥参数',
  401: '凭据缺失、混用、过期或已撤销，停止并让委托人核对授权',
  403: '传输、范围、人员或当前资源不允许该操作',
  404: '对象不存在或不可见',
  409: '版本、状态、幂等键或游标冲突。重新读取后决定，失效游标从 inbox 开始同步',
  413: '请求或文件超出限制',
  415: '文件类型不支持此操作',
  429: '短时频率或并发过高，按 Retry-After 秒数退避',
  503: '暂时不可用，按 Retry-After 退避，原样重试沿用原幂等键',
  507: '项目可用存储不足',
}

const json = (schema: unknown, example?: unknown) => ({ 'application/json': { schema, example } })
const binary = { type: 'string', format: 'binary' }
const bytes = { 'application/octet-stream': { schema: binary } }
const id = { type: 'integer', minimum: 1, maximum: 2147483647 }
const stringHeader = { schema: { type: 'string' } }
const errorSchema = z.object({
  code: z.string(),
  message: z.string(),
  requestId: z.string(),
  currentVersion: z.number().optional(),
  refresh: z.string().optional(),
  retryAfter: z.number().optional(),
})
const schema = (input: z.ZodType) => {
  const result = z.toJSONSchema(input, { io: 'input' })
  delete result.$schema
  return result
}

function issues() {
  return Object.fromEntries(
    Object.entries(messages).map(([key, description]) => {
      const status = Number(key)
      const retryAfter = status === 429 ? 60 : status === 503 ? 3 : undefined
      return [
        key,
        {
          description,
          headers: {
            'X-Request-Id': stringHeader,
            ...(retryAfter ? { 'Retry-After': { schema: { type: 'integer' } } } : {}),
          },
          content: json(
            { $ref: '#/components/schemas/Problem' },
            {
              code: statusCodes[status],
              message: description,
              requestId: '40e0322d-d897-428d-aad7-ed7d5087623d',
              retryAfter,
              ...(status === 409
                ? { currentVersion: 3, refresh: '/api/v1/projects/9/tasks/41/context' }
                : {}),
            },
          ),
        },
      ]
    }),
  )
}

function parameters(path: string, entry: Spec) {
  const result: unknown[] = [...path.matchAll(/\{(\w+)\}/g)].map(([, name]) => ({
    in: 'path',
    name,
    required: true,
    schema: id,
    description: (
      {
        p: 'me.project.id',
        task: 'task.id，非 num',
        resource: '资源 id',
        version: '稳定的 versionId，非 number',
        file: '文件 id',
      } as Record<string, string>
    )[name],
  }))
  if (entry.query) {
    const query = schema(entry.query)
    for (const [name, definition] of Object.entries(query.properties || {})) {
      const integer = ['page', 'line', 'parent', 'base', 'version'].includes(name)
      result.push({
        in: 'query',
        name,
        required: query.required?.includes(name) ?? false,
        schema: integer && typeof definition === 'object' ? { ...definition, ...id } : definition,
      })
    }
  }
  if (entry.method !== 'GET')
    result.push({
      in: 'header',
      required: true,
      name: 'Idempotency-Key',
      schema: { type: 'string', minLength: 1, maxLength: 128, pattern: '^[!-~]+$' },
      description: '每个动作生成一个随机 UUID。同内容重试复用该键，30 天内可重播，修改内容需换键。',
    })
  if (entry.download)
    result.push({ in: 'header', name: 'Range', schema: { type: 'string' }, example: 'bytes=0-1023' })
  return result
}

function operation(path: string, e: Spec) {
  const { operationId, summary, scopes, multipart, body, download, example } = e
  const writing = e.method !== 'GET'
  const headers = {
    'X-Request-Id': stringHeader,
    ...(writing ? { 'Idempotent-Replay': { ...stringHeader, description: '仅重播返回 true' } } : {}),
  }
  const success = {
    description: '成功',
    headers,
    content: download ? bytes : json(schema(responses[operationId]), example),
  }
  const errors = [
    400,
    401,
    403,
    404,
    409,
    429,
    503,
    ...(writing ? [413, 415] : []),
    ...(multipart ? [507] : []),
    ...(operationId === 'getFileText' ? [415] : []),
  ]
  return {
    operationId,
    summary,
    'x-orbit-scopes': scopes,
    parameters: parameters(path, e),
    requestBody: multipart
      ? {
          required: true,
          description:
            '一个 file 部件，字节上限见 /me 的 project.maxFileBytes。支持任意文件类型，发布新版需保留原扩展名。',
          content: {
            'multipart/form-data': {
              schema: {
                type: 'object',
                required: ['file'],
                properties: { file: binary },
                additionalProperties: false,
              },
            },
          },
        }
      : body
        ? { required: true, content: json(schema(body)) }
        : undefined,
    responses: {
      200: success,
      ...Object.fromEntries(errors.map((n) => [n, { $ref: '#/components/responses/' + n }])),
      ...(download
        ? {
            206: {
              description: '单段下载',
              headers: { ...headers, 'Content-Range': stringHeader },
              content: bytes,
            },
            416: { description: '无效字节范围', headers: { ...headers, 'Content-Range': stringHeader } },
          }
        : {}),
    },
  }
}

export function openapi(endpoints: Endpoint[]) {
  const paths: Record<string, Record<string, unknown>> = {}
  for (const route of [...discovery, ...endpoints]) {
    const path = (discovery.includes(route) ? route.path : '/projects/:p' + route.path).replace(
      /:(\w+)/g,
      '{$1}',
    )
    const methods = (paths[path] ??= {})
    methods[route.method.toLowerCase()] = operation(path, route)
  }
  return {
    openapi: '3.1.1',
    info: {
      title: 'Orbit Agent API',
      version,
      description:
        '单项目个人授权。先读 /me，取 links.inbox，再读取 task.context。分页 limit 默认 20，上限 50，沿用 next 非空值作 offset。每份授权 120 次/分钟、最多 6 个并发。按错误响应退避。',
    },
    servers: [{ url: origin + '/api/v1' }],
    externalDocs: { url: origin + '/AGENT.md' },
    security: [{ agentToken: [] }],
    'x-orbit-scopes': agentScopes,
    paths,
    components: {
      securitySchemes: {
        agentToken: {
          type: 'http',
          scheme: 'bearer',
          description:
            '从 ORBIT_API_TOKEN 读取。仅发往指定站点，不混用网页 Cookie。HTTP 不加密令牌，公网建议使用 HTTPS。',
        },
      },
      schemas: { Problem: schema(errorSchema) },
      responses: issues(),
    },
  }
}

// Only trusted deployment origins may appear in published links. Keep the
// route descriptions static and the credential-bearing API strictly separate.
export async function publishContract(app: FastifyInstance, endpoints: Endpoint[]) {
  const docs = async (path: string) => readFile(new URL('../../../../' + path, import.meta.url), 'utf8')
  const publicFiles: Record<string, string> = {
    '/AGENT.md': await docs('docs/AGENT.md'),
    '/AGENT.en.md': await docs('docs/AGENT.en.md'),
    '/SKILL.md': await docs('skills/orbit-collaboration/SKILL.md'),
    '/openapi.json': JSON.stringify(openapi(endpoints)),
  }
  for (const [path, source] of Object.entries(publicFiles)) {
    app.get(path, async (req, reply) =>
      reply
        .type(path.endsWith('.json') ? 'application/json' : 'text/markdown; charset=utf-8')
        .header('Cache-Control', 'no-cache')
        .send(source.replaceAll(origin, () => req.origin)),
    )
  }
}
