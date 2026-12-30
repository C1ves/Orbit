import { randomInt, randomUUID } from 'node:crypto'
import { createCanvas } from '@napi-rs/canvas'
import { z } from 'zod'
import { id, identity, member, param, writeMember, type Context } from '../context.ts'
import { check, transaction, type DB } from '../db.ts'
import { policy, requireService, target, type Target } from './config.ts'
import { finish, reserve, safeError, safeOutcome } from './usage.ts'
import { trackRun } from './activeRuns.ts'
import { meter, run, plain } from './run.ts'
import { audit, onFailure } from '../security/audit.ts'
import { authorizeModelChange, modelEvent } from './modelAudit.ts'
import { ModelConnectionError } from './network.ts'

async function probe(
  t: Target,
  signal: AbortSignal,
  usage: ReturnType<typeof meter>,
  authorize: () => Promise<void>,
) {
  let failure = ''
  const code = randomUUID().slice(0, 8)
  const base = { target: t, usage, authorize, signal, system: '仅进行合成样例测试。' }
  try {
    await run({ ...base, tools: [], prompt: '请回答 OK' })
  } catch (e) {
    failure = safeError(e, signal)
    // Network, credentials and quota errors apply equally to both modes.
    // A second non-streaming request would hide the cause and repeat work.
    if (e instanceof ModelConnectionError || signal.aborted) return failure
  }
  if (!usage.basic) {
    try {
      await plain(t, base.system, '请回答 OK', signal, usage, authorize)
      failure = '不支持流式响应'
    } catch (e) {
      failure = safeError(e, signal)
    }
  }
  if (usage.stream && usage.basic) {
    try {
      const text = await run({
        ...base,
        prompt: '调用 read_sample 后只回答返回的随机字符串。',
        tools: [
          {
            name: 'read_sample',
            description: '读取随机字符串',
            label: '合成样例',
            parameters: { type: 'object', properties: {} },
            execute: async () => ({ content: [{ type: 'text', text: code }], details: null }),
          },
        ],
      })
      usage.tools = usage.tools && text.includes(code)
      if (!usage.tools) failure = '未正确回传工具结果'
    } catch (e) {
      failure = safeError(e, signal)
      usage.tools = false
    }
  }
  return failure
}

async function checkVision(
  t: Target,
  signal: AbortSignal,
  usage: ReturnType<typeof meter>,
  authorize: () => Promise<void>,
) {
  const sample = createCanvas(384, 96),
    ctx = sample.getContext('2d')
  const colors = ['#f00000', '#00b000', '#0040ff', '#ffed00']
  let expected = ''
  for (let i = 0; i < 4; i++) {
    const k = randomInt(colors.length)
    ctx.fillStyle = colors[k]
    ctx.fillRect(i * 96, 0, 96, 96)
    expected += '红绿蓝黄'[k]
  }
  try {
    const answer = await run({
      target: { ...t, vision: true },
      signal,
      usage,
      authorize,
      system: '仅进行合成图片测试。',
      prompt: '从左到右逐个识别四个等宽色块，只用红绿蓝黄四个字回答，相邻同色也分别写。',
      tools: [],
      image: {
        type: 'image',
        mimeType: 'image/png',
        data: sample.toBuffer('image/png').toString('base64'),
      },
    })
    return answer.replace(/[^红绿蓝黄]/g, '') === expected
  } catch {
    return false
  }
}

export function testModel(ctx: Context, base: string) {
  const { app, db, invalidateCatalog } = ctx
  app.post(base + '/test', async (req, reply) => {
    const uid = req.user.id
    const p = param(req)
    const entry = modelEvent(req, '测试模型', p, 'model')
    return onFailure(db, entry, async () => {
      const { t, call, vision, accessEpoch, projectEpoch } = await transaction(db, async (c) => {
        requireService(await authorizeModelChange(c, req, p))
        const { model, revision, vision } = z
          .strictObject({ model: id, revision: id, vision: z.boolean().optional() })
          .parse(req.body)
        const project = await member(c, p, uid, 'manage')
        const t = await target(c, p, model, true)
        check(revision === t.revision, 409, '模型配置已更改，请刷新后重新确认接收方')
        return {
          t,
          vision,
          accessEpoch: project.access_epoch,
          projectEpoch: project.epoch,
          call: await reserve(c, p, uid, model, 'live', 'test'),
        }
      })
      const usage = meter(),
        controller = new AbortController(),
        signal = controller.signal
      const cancel = () => controller.abort()
      const unregister = trackRun(ctx, req, t, controller, true, authorize)
      reply.raw.once('close', cancel)
      async function authorize(c: DB = db) {
        check(!signal.aborted, 409, '测试已停止')
        if (c === db) check((await identity(c, req.sid)).id === uid, 401, '请重新登录')
        const project =
          c === db ? await member(c, p, uid, 'manage') : await writeMember(c, p, uid, 'manage', req.sid)
        check(
          !project.archived && project.access_epoch === accessEpoch && project.epoch === projectEpoch,
          409,
          '项目状态已变更',
        )
        requireService(await policy(c, c !== db))
        check(
          (await target(c, p, t.id, true)).revision === t.revision,
          409,
          '模型配置已更改，请重新测试',
        )
        check(!signal.aborted, 409, '测试已停止')
      }
      let result = '生成已取消'
      try {
        const failure = await probe(t, signal, usage, authorize)
        const capabilities = {
          basic: usage.basic,
          stream: usage.stream,
          tools: usage.tools,
          vision: vision && usage.stream ? await checkVision(t, signal, usage, authorize) : undefined,
        }
        await transaction(db, async (c) => {
          await authorize(c)
          const updated = await c.query(
            'UPDATE ai_models SET tested=now(),failure=$1,capabilities=$2 WHERE id=$3 AND revision=$4 AND project=$5',
            [failure ? safeOutcome(failure) : '', capabilities, t.id, t.revision, p],
          )
          check(updated.rowCount, 409, '配置已变更，请重新测试')
          await audit(c, {
            ...entry,
            result: failure ? '失败' : '成功',
            reason: failure ? safeOutcome(failure) : undefined,
            details: { project: p, ...capabilities },
          })
        })
        result = failure ? safeOutcome(failure) : '成功'
        invalidateCatalog(p)
        return { result, capabilities, tokens: usage.tokens }
      } finally {
        unregister()
        reply.raw.off('close', cancel)
        await finish(db, p, call, usage, result)
      }
    })
  })
}
