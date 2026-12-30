import { originsFor, trustedProxies } from './deployment.ts'
import { randomUUID } from 'node:crypto'
import { internalPath } from '@orbit/contracts'
import { agentAPI } from './agents/runtime.ts'
import { grants } from './agents/grants.ts'
import { deviceLogin } from './agents/device.ts'
import { downloads } from './downloads.ts'
import { operations } from './ops/index.ts'
import { searchRoutes } from './search.ts'
import { assistant } from './pi/assistant.ts'
import { platform } from './pi/platform.ts'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import serve from '@fastify/static'
import { collab } from './collab.ts'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { ZodError } from 'zod'
import { accounts } from './accounts.ts'
import { bootstrapAdmin } from './bootstrapAdmin.ts'
import { database, Problem } from './db.ts'
import { lifecycle } from './project/lifecycle.ts'
import { projectTrash } from './project/trash.ts'
import { projects } from './projects.ts'
import { tasks } from './tasks.ts'
import { discussions } from './messages/index.ts'
import { realtime } from './realtime.ts'
import { files } from './files/index.ts'
import { webLinks } from './links.ts'

export async function server(db = database(), origins = originsFor(process.env)) {
  await bootstrapAdmin(db)
  const app = Fastify({
    genReqId: () => randomUUID(),
    trustProxy: trustedProxies(),
    bodyLimit: 512 * 1024,
  })
  const { ctx, subscribe } = realtime(app, db)
  await app.register(cookie)
  app.setErrorHandler((error: any, req, reply) => {
    if (error instanceof ZodError) return reply.code(400).send({ message: '请检查输入内容和长度' })
    if (error instanceof Problem) return reply.code(error.statusCode).send({ message: error.message })
    if (error.code === '40P01' || error.code === '40001')
      return reply.code(409).send({ message: '有并发修改，请核对后重试' })
    if (error.code === '23503' || error.code === '23505')
      return reply.code(409).send({ message: '成员或关联对象无效，请刷新重试' })
    if (error.statusCode >= 400 && error.statusCode < 500)
      return reply.code(error.statusCode).send({ message: '请求格式错误或内容过大' })
    console.error(req.method, req.routeOptions.url, error.code || error.name)
    return reply.code(500).send({ message: '服务暂时不可用，请稍后重试' })
  })
  accounts(ctx, origins)
  app.get('/healthz', async (_req, reply) => {
    reply.header('Cache-Control', 'no-store')
    try {
      await db.query('SELECT 1 FROM migrations LIMIT 1')
      return { ok: true }
    } catch {
      return reply.code(503).send({ ok: false })
    }
  })
  operations(ctx)
  grants(ctx)
  deviceLogin(ctx)
  await downloads(app)
  platform(ctx)
  projects(ctx)
  webLinks(ctx)
  subscribe()
  const live = await collab(ctx)
  lifecycle(ctx, live)
  projectTrash(ctx, live)
  tasks(ctx, live)
  discussions(ctx)
  await files(ctx, live)
  searchRoutes(ctx, live)
  assistant(ctx, live)
  await agentAPI(ctx, live)
  const root = fileURLToPath(new URL('../../web/dist/', import.meta.url))
  if (existsSync(root)) {
    await app.register(serve, { root })
    // Deep links can be opened directly or refreshed. Never send the shell
    // for an unknown API operation, a missing asset or a malformed web route.
    for (const path of ['/login', '/device', '/download', '/p/*', '/admin', '/admin/*']) {
      app.get(path, async (req, reply) => {
        const page = req.url.split('?', 1)[0]
        const admin =
          /^\/admin(?:\/(?:(?:users|projects|agents)(?:\/\d+)?|audit|calls|models|settings))?\/?$/
        if (
          !['/login', '/device', '/download'].includes(page) &&
          !admin.test(page) &&
          !/^\/\d+\//.test(internalPath(page, () => 1))
        )
          throw new Problem(404, '页面不存在')
        reply.header('Cache-Control', 'no-cache')
        return reply.sendFile('index.html')
      })
    }
  }
  return app
}
