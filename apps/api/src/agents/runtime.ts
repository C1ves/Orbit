import type { FastifyRequest, FastifyReply } from 'fastify'
import multipart from '@fastify/multipart'
import { rm } from 'node:fs/promises'
import { ZodError, z } from 'zod'
import { publicPath } from '@orbit/contracts'
import { visibleText } from './resourceUtils.ts'
import type { Context } from '../context.ts'
import { param } from '../context.ts'
import { check, transaction, Problem, many } from '../db.ts'
import type { LiveDocs } from '../sources.ts'
import { receive, storedPath, maxFileBytes, sendBytes } from '../files/storage.ts'
import type { RawFile } from '../files/catalog.ts'
import type { Incoming } from '../files/index.ts'
import { authorize, identify, enter, ensureValid, fingerprint, type Ticket } from './authorization.ts'
import { execute, actionKey } from './once.ts'
import { Conflict, type Endpoint, type Operation } from './endpoint.ts'
import { taskWrites } from './taskWrites.ts'
import { reads } from './inbox.ts'
import { resources } from './resources.ts'
import { cursorCodec } from './cursors.ts'
import { discovery, publishContract, statusCodes } from './contract.ts'

declare module 'fastify' {
  interface FastifyContextConfig {
    operationId?: string
  }
}

export const endpoints: Endpoint[] = [...reads, ...taskWrites, ...resources]
type Tracking = { id: string; code?: string; ticket?: Ticket; cancelled?: boolean }
function requestError(error: unknown) {
  if (error instanceof Problem) return error
  if (error instanceof ZodError) {
    const field = error.issues[0]?.path
      .map(String)
      .filter((s) => /^[a-zA-Z0-9_]{1,32}$/.test(s))
      .join('.')
    return new Problem(400, field ? '请检查字段 ' + field : '请根据接口契约检查参数')
  }
  const { code, statusCode } = error as { code?: string; statusCode?: number }
  if (code && ['23503', '23505', '40P01', '40001'].includes(code))
    return new Problem(409, '数据已更新，请读取当前版本')
  if (statusCode && statusCode >= 400 && statusCode < 500)
    return new Problem(statusCode, '请求格式错误或内容过大')
  return new Problem(503, '服务暂不可用，请稍后重试')
}

export async function agentAPI(ctx: Context, live: LiveDocs) {
  const { db } = ctx
  await publishContract(ctx.app, endpoints)
  await ctx.app.register(
    async (app) => {
      const activity = new WeakMap<FastifyRequest, Tracking>()
      await app.register(multipart, {
        throwFileSizeLimit: false,
        limits: { files: 1, fields: 0, parts: 2 },
      })
      app.addHook('onRequest', async (req, reply) => {
        const tracking: Tracking = { id: req.routeOptions.config.operationId || 'unmatched' }
        activity.set(req, tracking)
        reply.header('X-Request-Id', req.id).header('Cache-Control', 'no-store')
        const ticket = await identify(db, fingerprint(req))
        tracking.ticket = ticket
        const exit = enter(ticket.agent)
        const writing = req.method !== 'GET' && req.method !== 'HEAD'
        const stop = ctx.trackAccess(
          { uid: ticket.uid, agent: ticket.agent, project: ticket.p, writing },
          () => {
            tracking.cancelled = true
            if (reply.raw.headersSent || !req.raw.complete) reply.raw.destroy()
          },
        )
        const timeout = setTimeout(
          () => {
            tracking.cancelled = true
            if (!req.raw.complete || reply.raw.headersSent) reply.raw.destroy()
          },
          Math.max(1, Math.min(ticket.remaining, writing ? 120_000 : 60_000)),
        )
        timeout.unref()
        reply.raw.once('close', () => {
          clearTimeout(timeout)
          stop()
          exit()
        })
      })
      app.setErrorHandler((error, req, reply) => {
        const issue = requestError(error)
        const tracking = activity.get(req)
        const code = statusCodes[issue.statusCode] || 'INVALID_REQUEST'
        if (tracking) tracking.code = code
        const retry = issue.statusCode === 429 ? 60 : issue.statusCode === 503 ? 3 : undefined
        if (retry) reply.header('Retry-After', retry)
        return reply.code(issue.statusCode).send({
          code,
          message: issue.message,
          requestId: req.id,
          retryAfter: retry,
          ...(issue instanceof Conflict
            ? {
                currentVersion: issue.current,
                refresh: '/api/v1/projects/' + tracking?.ticket?.p + issue.refresh,
              }
            : {}),
        })
      })
      app.addHook('onSend', async (req, reply, payload) => {
        const track = activity.get(req)
        if (track) {
          activity.delete(req)
          // Only server-registered operation IDs and numeric metadata go into usage.
          const ms = Math.round(reply.elapsedTime)
          // Avoid updating the grant row during concurrent repeatable-read requests.
          await db
            .query(
              `INSERT INTO agent_requests(agent,request_id,operation,status,duration,code)
       VALUES ((SELECT id FROM agent_grants WHERE id=$1 FOR KEY SHARE),$2,$3,$4,$5,$6)`,
              [track.ticket?.agent, req.id, track.id, reply.statusCode, ms, track.code],
            )
            .catch(() => console.error('Agent usage unavailable', req.id))
        }
        return payload
      })
      // A static web build also registers a wildcard. Keep unknown API routes
      // within this plugin so their authentication and errors stay consistent.
      app.all('/*', async () => {
        throw new Problem(404, '此接口不存在，请读取 /openapi.json')
      })

      for (const { path, operationId } of discovery) {
        app.get(path, { config: { operationId } }, async (req) => {
          const t = activity.get(req)!.ticket!
          return transaction(db, async (c) => {
            const { principal, account, grant } = await authorize(c, t, false)
            const { id, publicId, role, archived } = principal.project
            const name = visibleText(principal, principal.project.name)
            const site = req.origin,
              base = site + '/api/v1/projects/' + id
            const project = {
              id,
              name,
              role,
              archived: !!archived,
              maxFileBytes: await maxFileBytes(c, id),
              link: site + publicPath('/' + id + '/board', { project: publicId }),
              api: base,
            }
            const links = {
              inbox: base + '/inbox',
              changes: base + '/changes',
              search: base + '/search',
              openapi: site + '/openapi.json',
              guide: site + '/AGENT.md',
            }
            if (path === '/projects') return { items: [project], links }
            return {
              user: account,
              agent: { id: grant.id, name: grant.name, preset: grant.preset },
              project,
              scopes: [...principal.scopes],
              expires: grant.expires,
              links,
            }
          })
        })
      }
      for (const endpoint of endpoints) {
        const write = endpoint.method !== 'GET'
        app.route({
          method: endpoint.method,
          url: '/projects/:p' + endpoint.path,
          config: { operationId: endpoint.operationId },
          async handler(req: FastifyRequest, reply: FastifyReply) {
            const tracking = activity.get(req)!,
              t = tracking.ticket!,
              p = param(req)
            check(p === t.p)
            const keys = Object.keys(req.params as object).filter((k) => k !== 'p')
            const params = Object.fromEntries(keys.map((k) => [k, param(req, k)]))
            const key = write ? actionKey(req.headers['idempotency-key']) : ''
            const query = (endpoint.query ?? z.strictObject({})).parse(req.query)
            const body = endpoint.body?.parse(req.body)
            check(
              endpoint.scopes.every((s) => t.scopes.includes(s)),
              403,
              '缺少授权范围，请由本人在项目设置中核对',
            )
            let incoming: Incoming | undefined,
              moved = false
            try {
              if (endpoint.multipart) incoming = await receive(req, db, p)
              const { result, replay } = await transaction(db, async (c) => {
                if (!write) await c.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ')
                const { principal } = await authorize(c, t, write)
                check(
                  endpoint.scopes.every((s) => principal.scopes.has(s)),
                  403,
                  '当前授权范围不足',
                )
                check(!tracking.cancelled, 401, '授权已失效')
                const site = req.origin
                const project = principal.project.publicId
                const op: Operation = {
                  ...principal,
                  params,
                  query,
                  body,
                  incoming,
                  c,
                  live,
                  cursor: cursorCodec(t),
                  link: (path, keys) => site + publicPath('/' + p + '/' + path, { ...keys, project }),
                }
                const receipt = write
                  ? await execute(endpoint, op, key, req.id, site)
                  : { replay: false, result: await endpoint.run(op) }
                if (incoming && !receipt.replay) {
                  await incoming.commit()
                  moved = true
                }
                check(!tracking.cancelled && !req.raw.aborted, 401, '请求或授权已结束')
                await ensureValid(c, t)
                return receipt
              })
              if (endpoint.download) return sendBytes(req, reply, result as RawFile, 'download')
              if (replay) reply.header('Idempotent-Replay', 'true')
              else if (write) {
                ctx.notify(p)
                if (
                  endpoint.multipart ||
                  endpoint.path.includes('/files') ||
                  endpoint.path.endsWith('/actions') ||
                  endpoint.operationId === 'createTask'
                )
                  ctx.notifyFiles(p)
              }
              return result
            } catch (error) {
              if (moved && incoming) {
                const rows = await many(
                  db,
                  'SELECT FROM file_versions WHERE storage=$1',
                  incoming.blob.storage,
                ).catch(() => null)
                if (rows?.length === 0) await rm(storedPath(incoming.blob.storage), { force: true })
              }
              throw error
            } finally {
              await incoming?.cancel()
            }
          },
        })
      }
    },
    { prefix: '/api/v1' },
  )
}
