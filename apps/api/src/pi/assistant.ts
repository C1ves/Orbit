import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import {
  scopesByAccess,
  scopeRank,
  canForward,
  needsReceiverAcceptance,
  type ChatData,
  type Hit,
  type InkRef,
} from '@orbit/contracts'
import { identity, member, writeMember, param, id, link, type Context } from '../context.ts'
import { check, one, many, transaction, Problem, type DB } from '../db.ts'
import { catalog, consent, policy, requireService, settings, target } from './config.ts'
import { trackRun } from './activeRuns.ts'
import { protocolMemory } from './protocolMemory.ts'
import { webSearch } from './webSearch.ts'
import type { ThinkingContent } from '@earendil-works/pi-ai'
import { finish, reserve, safeError } from './usage.ts'
import { checkSource, type LiveDocs } from '../sources.ts'
import { toolbox } from './tools.ts'
import { systemPrompt, userPrompt, conversation } from './prompt.ts'
import { meter, run, plain } from './run.ts'
import { messagePage, modelHistory, pageQuery } from './history.ts'
import { outputRoutes, referenceInput } from './outputs.ts'
import { resolveReference } from './references.ts'
import { inkContext, inkReference, renderInk, resolveInk } from './ink.ts'
import { fileContext, fileGrants } from './fileAccess.ts'

const request = z
  .object({
    thread: id.optional(),
    model: id,
    text: z.string().trim().min(1),
    receiver: z.string().min(1).max(64),
    acceptedReceiver: z.string().max(64).optional(),
    accessEpoch: z.number().int().nonnegative().default(0),
    projectEpoch: z.number().int().nonnegative().default(0),
    thinking: z.boolean().optional(),
    webSearch: z.boolean().optional(),
    scope: z.enum(scopesByAccess),
    history: z.array(id).default([]),
    reference: referenceInput.optional(),
    currentCanvas: id.optional(),
    ink: inkReference.optional(),
    files: fileGrants,
    attachments: z
      .array(z.union([z.strictObject({ task: id }), link.extend({ text: z.string().min(1) }).strict()]))
      .default([]),
  })
  .strict()
export function assistant(ctx: Context, live: LiveDocs) {
  const { app, db, notifyChat } = ctx
  const base = '/api/projects/:p/assistant'
  outputRoutes(ctx, live, base)
  const active = new Map<number, AbortController>()
  const memory = protocolMemory()
  ctx.onProjectClose(memory.clearProject)
  const owned = (thread: number, uid: number, p: number, c: DB = db) =>
    one(c, 'SELECT id FROM conversations WHERE id=$1 AND uid=$2 AND project=$3', [thread, uid, p])
  app.get(base, async (req) => {
    const p = param(req),
      uid = req.user.id
    const response = await catalog(db, p, uid, await member(db, p, uid))
    if (response.reason) {
      const { found } = await one(
        db,
        'SELECT EXISTS(SELECT FROM conversations WHERE project=$1 AND uid=$2) AS found',
        [p, uid],
      )
      response.hasHistory = found
    }
    return response
  })
  app.post(base + '/ink', async (req, reply) => {
    const p = param(req)
    await member(db, p, req.user.id)
    const selection = inkReference.partial({ fingerprint: true }).parse(req.body)
    const ink = await resolveInk(db, live, p, selection)
    const image = (await renderInk(ink)).data
    // PNG encoding is asynchronous. Do not return an obsolete preview.
    await resolveInk(db, live, p, ink.ref)
    await identity(db, req.sid)
    await member(db, p, req.user.id)
    reply.header('Cache-Control', 'no-store')
    return { ...ink.ref, image }
  })
  app.get(base + '/threads', async (req) => {
    const p = param(req),
      uid = req.user.id
    await member(db, p, uid)
    return many(
      db,
      'SELECT id,title,updated FROM conversations WHERE uid=$1 AND project=$2 ORDER BY updated DESC',
      uid,
      p,
    )
  })
  app.get(base + '/threads/:t', async (req) => {
    const thread = param(req, 't'),
      p = param(req)
    await member(db, p, req.user.id)
    await owned(thread, req.user.id, p)
    return messagePage(db, thread, pageQuery.parse(req.query))
  })
  app.get(base + '/threads/:t/messages/:m', async (req) => {
    const thread = param(req, 't'),
      p = param(req)
    await member(db, p, req.user.id)
    await owned(thread, req.user.id, p)
    const page = await messagePage(db, thread, { limit: 1 }, param(req, 'm'))
    check(page.items.length)
    return page.items[0]
  })
  app.delete(base + '/threads/:t', async (req) => {
    const thread = param(req, 't'),
      p = param(req)
    await transaction(db, async (c) => {
      await writeMember(c, p, req.user.id, false, req.sid, 'pi')
      await owned(thread, req.user.id, p, c)
      await c.query('DELETE FROM conversations WHERE id=$1 AND uid=$2 AND project=$3', [
        thread,
        req.user.id,
        p,
      ])
    })
    active.get(thread)?.abort(new Problem(409, '对话已删除'))
    memory.clear(thread)
    const origin = req.headers['x-orbit-tab']
    notifyChat(p, req.user.id, {
      thread,
      deleted: true,
      origin: typeof origin === 'string' ? origin : undefined,
    })
    return { ok: true }
  })
  app.post(base + '/chat', async (req, reply) => {
    const uid = req.user.id,
      p = param(req)
    const project = await member(db, p, uid)
    check(!project.archived, 409, '项目已归档，仅可查看')
    const s = await settings(db, p)
    check(s.mode !== 'off', 503, '本项目尚未启用 Pi')
    requireService(await policy(db))
    const b = request.parse(req.body)
    check(
      project.access_epoch === b.accessEpoch && project.epoch === b.projectEpoch,
      409,
      '项目权限已变更，请重新核对',
    )
    check(!b.reference || b.thread, 400, '请选择当前会话中的引用')
    const { model, attachments, scope, receiver } = b
    check(!b.currentCanvas || scope !== 'message', 403, '仅消息与附件时请选择需要的白板文字')
    const canvas = b.currentCanvas
      ? await one(
          db,
          "SELECT id AS resource,name FROM resources WHERE project=$1 AND id=$2 AND kind='canvas'",
          [p, b.currentCanvas],
        )
      : undefined
    const entry = (await catalog(db, p, uid, project)).models.find((m) => m.id === model)
    check(entry, 403, '请重新选择可用模型')
    const canUse = entry.tools
    check(canUse || scope === 'message', 400, '该模型仅能处理消息与附件')
    const t = await target(db, p, model)
    check(receiver === t.id + ':' + t.receiverRevision, 409, '接收方已改变，请重新核对')
    check(!b.acceptedReceiver || b.acceptedReceiver === receiver, 409, '发送确认已过期，请重新核对')
    check(
      t.features || (b.thinking === undefined && b.webSearch === undefined),
      400,
      '该模型不支持 DeepSeek 选项',
    )
    if (t.features)
      t.features = {
        thinking: b.thinking ?? t.features.thinking,
        webSearch: b.webSearch ?? t.features.webSearch,
      }
    check(!b.ink || t.vision, 400, '当前模型不支持识图，请更换模型')
    check(!b.files.length || (canUse && t.stream), 400, '请更换支持工具调用的模型以读取共享文件')
    const files = await fileContext(db, p, b.files, receiver, scope, !!t.vision)
    const data: ChatData = { scope, modelName: t.name }
    if (files.enabled) data.files = b.files
    const selected = b.ink ? await resolveInk(db, live, p, b.ink) : undefined
    const image = selected && (await renderInk(selected))
    // A reply may compare multiple whiteboards. Verify every image in the
    // model's context but only offer insertion for an unambiguous target.
    const images = new Set<number>()
    const context = inkContext(db, live, p)
    function recordInk(ref: InkRef) {
      images.add(ref.resource)
      context.remember(ref)
      if (images.size === 1) data.ink = { ...ref, key: data.ink?.key ?? randomUUID() }
      else delete data.ink
    }
    if (selected) recordInk(selected.ref)
    const verify = async (controller?: AbortController) => {
      await context.verify(controller)
      if (controller) await files.verify()
      for (const a of attachments) {
        if ('task' in a)
          await one(db, 'SELECT id FROM tasks WHERE id=$1 AND project=$2 AND deleted IS NULL', [
            a.task,
            p,
          ])
        else await checkSource(db, live, p, a)
      }
    }
    await verify()
    let thread: number = b.thread ? (await owned(b.thread, uid, p)).id : 0
    check(!active.has(thread), 409, '当前会话已有回复正在生成')
    const controller = new AbortController(),
      signal = controller.signal
    if (thread) active.set(thread, controller)
    const unregister = trackRun(ctx, req, t, controller, false, checkRun)
    const res = reply.raw
    res.on('close', () => {
      if (!res.writableEnded) controller.abort()
    })
    const usage = meter()
    let reference: Awaited<ReturnType<typeof resolveReference>> | undefined
    let continuation: { answer: string; blocks: ThinkingContent[] } | undefined
    let call: number | undefined,
      userMessage: number | undefined,
      result = '成功',
      body = '',
      started = false
    const send = (event: object) => {
      if (!res.destroyed && !res.writableEnded) res.write(JSON.stringify(event) + '\n')
    }
    async function checkAccess(c: DB) {
      if (c === db) check((await identity(c, req.sid)).id === uid, 401, '会话已结束')
      const access =
        c === db ? await member(c, p, uid) : await writeMember(c, p, uid, false, req.sid, 'pi')
      check(
        !access.archived && access.epoch === b.projectEpoch && access.access_epoch === b.accessEpoch,
        409,
        '项目状态已变更',
      )
      if (thread) await owned(thread, uid, p, c)
    }
    async function checkRun(c: DB = db) {
      signal.throwIfAborted()
      await checkAccess(c)
      requireService(await policy(c, c !== db))
      const current = await settings(c, p)
      check(
        current.mode === s.mode && s.skills.every((k) => current.skills.includes(k)),
        403,
        '助手配置已变更',
      )
      check(current.selectable || current.defaultModel === t.id, 403, '模型已停用')
      const activeModel = await target(c, p, t.id)
      check(
        activeModel.receiverRevision === t.receiverRevision &&
          activeModel.tools === t.tools &&
          activeModel.stream === t.stream &&
          activeModel.vision === t.vision,
        409,
        '模型配置已变更',
      )
      signal.throwIfAborted()
    }
    async function authorize() {
      await checkRun()
      await verify(controller)
      await reference?.verify()
      signal.throwIfAborted()
    }
    const web = webSearch({
      target: t,
      question: b.text,
      project: project.name,
      data,
      signal,
      usage,
      authorize,
      progress: () => send({ progress: '正在搜索网页' }),
    })
    try {
      const { rows: history, read } = await modelHistory(
        db,
        thread,
        receiver,
        scope,
        b.history,
        b.reference?.message,
        async (row) =>
          (row.receiver === receiver || (!!b.acceptedReceiver && canForward(row, receiver))) &&
          files.include(row.data, row.receiver) &&
          context.include(row.data),
        project.access_epoch,
      )
      const prior: Hit[] = []
      const known = new Set<string>()
      for (const m of history.toReversed()) {
        if (m.receiver !== receiver || scopeRank(m.data.scope) > scopeRank(scope)) continue
        for (const h of m.data.sources || []) {
          if (h.kind === 'file' || h.kind === 'folder') continue
          const key = h.kind + ':' + h.id
          if (known.has(key)) continue
          known.add(key)
          prior.push(h)
        }
      }
      const limit = t.contextWindow - t.maxTokens
      const { recent, origins } = conversation(history, Math.max(0, Math.floor(limit * 0.6)))
      const enabled = canUse ? s.skills : []
      const box = canUse
        ? await toolbox({
            db,
            p,
            live,
            zone: project.timezone,
            data,
            enabled,
            attachments,
            prior,
            authorize,
            recordInk,
            signal,
            history: read,
            currentCanvas: b.currentCanvas,
            vision: t.vision && !selected,
            files,
            webSearch: web.search,
          })
        : { tools: [], catalog: '', gaps: new Set<string>(), facts: undefined, transcript: undefined }
      const system = systemPrompt(
        project.timezone,
        scope,
        box.tools.map((t) => t.name),
        box.catalog,
        selected ? 'selection' : t.vision && scope !== 'message' ? 'canvas' : undefined,
      )
      if (b.reference)
        reference = await resolveReference(
          db,
          live,
          { p, uid, thread, message: b.reference.message },
          receiver,
          scope,
          b.reference,
          box.facts,
          context.include,
          files.include,
        )
      const prompt = userPrompt(
        b.text,
        attachments,
        scope,
        project.name,
        reference,
        canvas,
        selected?.ref.strokes.length,
        files.view.labels,
      )
      await authorize()
      const accepted = await transaction(db, async (c) => {
        await checkRun(c)
        const last = await consent(c, p, uid)
        check(
          !needsReceiverAcceptance(last, receiver, scope) || b.acceptedReceiver === receiver,
          409,
          '发送前请核对接收方和资料范围',
        )
        if (last.lastReceiver !== receiver || last.lastScope !== scope)
          await c.query(
            `INSERT INTO pi_receivers(project,uid,receiver,scope) VALUES($1,$2,$3,$4)
           ON CONFLICT(project,uid) DO UPDATE SET receiver=excluded.receiver,scope=excluded.scope`,
            [p, uid, receiver, scope],
          )
        if (!thread)
          thread = (
            await one(c, 'INSERT INTO conversations(uid,project,title) VALUES($1,$2,$3) RETURNING id', [
              uid,
              p,
              b.text.slice(0, 52),
            ])
          ).id
        const user = await one(
          c,
          "INSERT INTO chat_messages(thread,role,receiver,body,data,access_epoch) VALUES($1,'user',$2,$3,$4,$5) RETURNING id,role,body,receiver,data,created",
          [
            thread,
            receiver,
            b.text,
            {
              scope,
              modelName: t.name,
              attachments,
              currentCanvas: b.currentCanvas,
              files: data.files,
              ink: data.ink,
              reference:
                b.reference && reference
                  ? { message: b.reference.message, key: b.reference.key, title: reference.value.title }
                  : undefined,
            },
            project.access_epoch,
          ],
        )
        const call = await reserve(c, p, uid, model, s.mode, 'chat')
        signal.throwIfAborted()
        return { user, call }
      })
      const { user } = accepted
      call = accepted.call
      active.set(thread, controller)
      userMessage = user.id
      reply.hijack()
      res.writeHead(200, {
        'Content-Type': 'application/x-ndjson; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Accel-Buffering': 'no',
      })
      started = true
      send({ thread, user })
      const emit = (e: { text?: string; progress?: string }) => {
        if (signal.aborted) return
        if (e.text) {
          body += e.text
          // Do not briefly show an unverified answer when the user's request
          // explicitly requires web evidence. Only the final verdict may
          // substitute for a search that did not return usable results.
          if (web.waitingForEvidence()) return
        }
        send(e)
      }
      if (!t.stream) {
        if (t.features?.thinking) emit({ progress: '思考中' })
        const answer = await plain(t, system, prompt, signal, usage, authorize, recent)
        await authorize()
        emit({ text: answer })
      } else {
        const facts = box.facts
        let streamed = false
        const output = await run({
          target: t,
          usage,
          system,
          prompt,
          image,
          tools: box.tools,
          history: recent,
          replay: t.features?.thinking
            ? memory.read(thread, receiver, project.access_epoch, origins)
            : undefined,
          remember: (answer, blocks) => {
            continuation = { answer, blocks }
          },
          signal,
          authorize,
          emit(event) {
            if (!event.text) return emit(event)
            streamed = true
            const text = facts ? facts.push(event.text) : event.text
            if (text) emit({ text })
          },
        })
        if (box.transcript) {
          // The structured preview is the whole deliverable. A provisional
          // preamble is never copied into the shared text box.
          if (streamed) body = box.transcript
          else emit({ text: box.transcript })
        } else {
          const tail = streamed ? facts?.flush() : (facts?.render(output) ?? output)
          if (tail) emit({ text: tail })
        }
      }
      await authorize()
      body = web.finalize(body)
      if (box.gaps.size && !box.transcript) emit({ text: '\n\n资料缺口：' + [...box.gaps].join('、') })
      check(body || data.items || data.document, 502, '未收到有效回复')
      if (
        !data.sources?.length &&
        scope !== 'message' &&
        canUse &&
        prior.length &&
        (data.document || data.items)
      )
        data.sources = prior.map(({ taskRead, ...source }) => source)
    } catch (e) {
      if (!started) throw e
      data.error = result = files.error ?? context.error ?? safeError(e, signal)
      delete data.ink
      if (context.error || files.error || web.waitingForEvidence()) {
        body = ''
        delete data.sources
      }
      if (signal.aborted || context.error || files.error) {
        delete data.document
        delete data.items
      }
    } finally {
      context.close()
      try {
        if (started && signal.reason instanceof Problem) {
          result = '生成已取消'
          send({ error: signal.reason.message })
        } else if (started) {
          context.bind(data)
          const saved = await transaction(db, async (c) => {
            if (signal.reason instanceof Problem) throw signal.reason
            // Allow a caller's own stop to keep the visible partial reply. A
            // revoked account/session or retired membership must never write.
            if (signal.aborted || data.error) await checkAccess(c)
            else await checkRun(c)
            // Keep the prompt and reply together when permissions narrow, even
            // if a later summary only quotes another response indirectly.
            const fileReads = files.dependencies
            if (fileReads.length) {
              data.fileReads = fileReads
              await c.query('UPDATE chat_messages SET data=data||$2::jsonb WHERE id=$1', [
                userMessage,
                { fileReads },
              ])
            }
            const row = await one(
              c,
              `INSERT INTO chat_messages(thread,role,receiver,body,data,based_on_draft,access_epoch)
               SELECT id,'assistant',$2,$3,$4,$5,$6 FROM conversations WHERE id=$1 AND project=$7 AND uid=$8
               RETURNING id,role,body,receiver,data,created,based_on_draft AS "basedOnDraft"`,
              [thread, receiver, body, data, reference?.kind === 'draft', project.access_epoch, p, uid],
            )
            await c.query('UPDATE conversations SET updated=now() WHERE id=$1', [thread])
            return row
          })
          if (
            continuation &&
            !signal.aborted &&
            !data.error &&
            !reference &&
            saved.body === continuation.answer
          )
            memory.put(
              p,
              thread,
              receiver,
              project.access_epoch,
              saved.id,
              saved.body,
              continuation.blocks,
            )
          send({ done: saved })
          const origin = req.headers['x-orbit-tab']
          // The originating tab cannot receive the final row on an aborted
          // response. Let it reconcile the temporary bubble through SSE too.
          notifyChat(p, uid, {
            thread,
            origin: !signal.aborted && typeof origin === 'string' ? origin : undefined,
          })
        }
      } catch {
        result = '会话保存失败'
        send({ error: result })
      } finally {
        unregister()
        active.delete(thread)
        try {
          if (call) await finish(db, p, call, usage, result)
        } finally {
          if (started) res.end()
        }
      }
    }
  })
  app.addHook('preClose', async () => {
    memory.close()
    for (const ctrl of active.values()) ctrl.abort()
  })
}
