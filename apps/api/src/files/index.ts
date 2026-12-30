import multipart from '@fastify/multipart'
import { rm } from 'node:fs/promises'
import { z } from 'zod'
import { extension } from '@orbit/contracts'
import { id, key, member, writeMember, once, param, type Context } from '../context.ts'
import { one, check, transaction, many, type DB } from '../db.ts'
import { lock } from '../taskWrites.ts'
import type { LiveDocs } from '../sources.ts'
import {
  filename,
  kindOf,
  receive,
  maxFileBytes,
  collect,
  sendBytes,
  storedPath,
  prepareStorage,
} from './storage.ts'
import {
  listing,
  links,
  fileBytes,
  revisions,
  activeEntry,
  checkParent,
  availableName,
  addVersion,
  checkSpace,
  organize,
  rename,
  impact,
  affected,
} from './catalog.ts'

const base = '/api/projects/:p/files'
const ids = z
  .array(id)
  .min(1)
  .max(300)
  .transform((list) => [...new Set(list)])
const queryId = z.coerce.number().pipe(id)
const upload = z.object({
  key,
  parent: queryId.optional(),
  mode: z.enum(['new', 'update', 'keep']).default('new'),
  target: queryId.optional(),
  base: queryId.optional(),
  task: queryId.optional(),
})
const batch = z.object({
  key,
  ids,
  action: z.enum(['move', 'trash', 'restore', 'purge']),
  parent: id.nullable().optional(),
})
export async function attach(
  c: DB,
  p: number,
  uid: number,
  task: number,
  file: number,
  version?: number,
) {
  const current = await lock(c, p, task)
  check(
    !version || current.state === 'todo' || current.state === 'doing',
    409,
    '任务已提交，不能替换交付版本',
  )
  if (version) await fileBytes(c, p, file, version)
  const row = await activeEntry(c, p, file)
  check(row.kind !== 'folder', 400, '请选择文件')
  await c.query(
    `INSERT INTO task_files(project,task,file,author,submitted_version) VALUES($1,$2,$3,$4,$5)
      ON CONFLICT(task,file) DO UPDATE SET submitted_version=EXCLUDED.submitted_version,author=EXCLUDED.author,agent=EXCLUDED.agent
      WHERE EXCLUDED.submitted_version IS NOT NULL AND task_files.submitted_version IS DISTINCT FROM EXCLUDED.submitted_version`,
    [p, task, file, uid, version],
  )
}
export type Incoming = Awaited<ReturnType<typeof receive>>
export async function publish(
  c: DB,
  p: number,
  uid: number,
  manage: boolean,
  incoming: Incoming,
  b: Omit<z.infer<typeof upload>, 'key'>,
) {
  const { name, blob } = incoming
  await checkSpace(c, p, blob.bytes)
  let entry
  if (b.mode === 'update') {
    check(b.target && b.base, 400, '更新时请指定文件和当前版本')
    entry = await activeEntry(c, p, b.target)
    check(entry.owner === uid || manage, 403, '仅上传者或项目管理员可以发布新版')
    check(
      entry.kind === kindOf(name) && extension(entry.name) === extension(name),
      400,
      '新版本应保留原文件类型和扩展名',
    )
    await fileBytes(c, p, b.target, b.base)
  } else {
    const parent = b.parent ?? null
    await checkParent(c, p, parent)
    const next = await availableName(c, p, parent, name, b.mode === 'keep')
    entry = await one(
      c,
      'INSERT INTO project_files(project,parent,name,kind,owner) VALUES ($1,$2,$3,$4,$5) RETURNING id,current_version AS version',
      [p, parent, next, kindOf(name), uid],
    )
  }
  const result = await addVersion(c, entry, uid, blob, b.base ?? null)
  if (b.task && !result.conflict) await attach(c, p, uid, b.task, entry.id)

  return result
}
export async function files({ app, db, notifyFiles, trackAccess }: Context, live: LiveDocs) {
  await prepareStorage()
  // Stream files with a per-project limit. Regular bodies keep the server's small limit.
  await app.register(async (server) => {
    await server.register(multipart, {
      throwFileSizeLimit: false,
      limits: { files: 1, fields: 0, parts: 2 },
    })
    server.post(base + '/upload', async (req) => {
      const p = param(req),
        uid = req.user.id
      const project = await member(db, p, uid)
      check(!project.archived, 409, '项目已归档')
      const b = upload.parse(req.query)
      check(b.mode === 'update' || (!b.target && !b.base), 400, '请选择上传方式')
      const stop = trackAccess({ uid, sid: req.sid, project: p, writing: true }, () => req.raw.destroy())
      const incoming = await receive(req, db, p).finally(stop)
      const { name, blob } = incoming
      let moved = false
      try {
        const receipt = await transaction(db, async (c) => {
          const { manage, epoch, access_epoch } = await writeMember(c, p, uid, false, req.sid)
          check(
            epoch === project.epoch && access_epoch === project.access_epoch,
            409,
            '项目访问状态已更新，上传已取消',
          )
          const request = { ...b, name, digest: blob.digest, bytes: blob.bytes }
          return once(c, p, uid, 'file-upload', request, async () => {
            const result = await publish(c, p, uid, manage, incoming, b)
            check(!req.raw.aborted && !req.raw.socket?.destroyed, 400, '上传已取消')
            await incoming.commit()
            moved = true
            return result
          })
        })
        notifyFiles(p)
        return receipt
      } catch (e) {
        if (moved) {
          // COMMIT acknowledgements can be lost. Only unlink a known orphan.
          const persisted = await many(
            db,
            'SELECT 1 FROM file_versions WHERE storage=$1',
            blob.storage,
          ).catch(() => null)
          if (persisted?.length === 0) await rm(storedPath(blob.storage), { force: true })
        }
        throw e
      } finally {
        await incoming.cancel()
      }
    })
  })
  app.get(base, async (req) => {
    const p = param(req)
    await member(db, p, req.user.id)
    const [entries, refs, maxBytes] = await Promise.all([
      listing(db, p),
      links(db, p),
      maxFileBytes(db, p),
    ])
    return { entries, links: refs, maxBytes }
  })
  app.post(base + '/folders', async (req) => {
    const p = param(req),
      uid = req.user.id
    const b = z.object({ key, name: z.string(), parent: id.nullable().default(null) }).parse(req.body)
    const result = await transaction(db, async (c) => {
      await writeMember(c, p, uid, false, req.sid)
      return once(c, p, uid, 'folder', b, async () => {
        await checkParent(c, p, b.parent)
        const name = await availableName(c, p, b.parent, b.name, false)
        return one(
          c,
          "INSERT INTO project_files(project,parent,name,kind,owner) VALUES($1,$2,$3,'folder',$4) RETURNING id",
          [p, b.parent, name, uid],
        )
      })
    })
    notifyFiles(p)
    return result
  })
  app.patch(base + '/:file', async (req) => {
    const p = param(req),
      uid = req.user.id,
      id = param(req, 'file')
    const input = z.object({ name: z.string() }).parse(req.body)
    const result = await transaction(db, async (c) => {
      const { manage } = await writeMember(c, p, uid, false, req.sid)
      return rename(c, p, uid, manage, id, filename(input.name))
    })
    notifyFiles(p)
    return result
  })
  app.post(base + '/batch', async (req) => {
    const p = param(req),
      uid = req.user.id
    const b = batch.parse(req.body)
    const result = await transaction(db, async (c) => {
      const { manage } = await writeMember(c, p, uid, false, req.sid)
      return once(c, p, uid, 'arrange-files', b, () => organize(c, p, uid, manage, b))
    })
    notifyFiles(p)
    if (b.action === 'purge') await collect(db)
    return result
  })
  app.post(base + '/impact', async (req) => {
    const p = param(req),
      uid = req.user.id
    const { manage } = await member(db, p, uid)
    const input = z.object({ ids }).parse(req.body)
    const targets = affected(await listing(db, p), input.ids, 'purge', uid, manage)
    return impact(db, live, p, uid, targets.ids)
  })
  app.get(base + '/:file/versions', async (req) => {
    const p = param(req),
      id = param(req, 'file')
    await member(db, p, req.user.id)
    await activeEntry(db, p, id)
    return { versions: await revisions(db, p, id) }
  })
  app.post(base + '/:file/versions', async (req) => {
    const p = param(req),
      uid = req.user.id,
      file = param(req, 'file')
    const b = z
      .object({ key, version: id, base: id, keepCurrent: z.boolean().optional() })
      .parse(req.body)
    const result = await transaction(db, async (c) => {
      const { manage } = await writeMember(c, p, uid, false, req.sid)
      const request = { ...b, file }
      return once(c, p, uid, 'restore-file', request, async () => {
        const entry = await activeEntry(c, p, file)
        check(manage || uid === entry.owner, 403, '仅上传者或项目管理员可以操作')
        check(b.base === entry.version, 409, '已有新版本，请核对后再恢复')
        const original = await fileBytes(c, p, file, b.version)
        if (b.keepCurrent) {
          // The sync trigger watches project_files, which keeping a revision leaves untouched.
          await c.query(
            `UPDATE file_versions SET conflict=false WHERE file=$1 AND id=$2 AND conflict
             RETURNING desktop_mark($3,'file',file)`,
            [file, b.version, p],
          )
          return { id: file, version: entry.version }
        }
        return addVersion(c, entry, uid, original, b.base, b.version)
      })
    })
    notifyFiles(p)
    return result
  })
  app.get(base + '/:file/content', async (req, reply) => {
    const p = param(req),
      file = param(req, 'file')
    const stop = trackAccess({ uid: req.user.id, sid: req.sid, project: p }, () => reply.raw.destroy())
    reply.raw.once('close', stop)
    await member(db, p, req.user.id)
    const b = z
      .object({
        version: queryId.optional(),
        mode: z.enum(['preview', 'download', 'thumb']).default('preview'),
      })
      .parse(req.query)
    const row = await fileBytes(db, p, file, b.version)
    return sendBytes(req, reply, row, b.mode)
  })
  for (const method of ['POST', 'DELETE'] as const)
    app.route({
      method,
      url: '/api/projects/:p/tasks/:t/files',
      async handler(req) {
        const p = param(req),
          t = param(req, 't'),
          uid = req.user.id
        const { file } = z.object({ file: id }).parse(req.body)
        await transaction(db, async (c) => {
          await writeMember(c, p, uid, false, req.sid)
          if (method === 'POST') await attach(c, p, uid, t, file)
          else {
            await lock(c, p, t)
            await c.query('DELETE FROM task_files WHERE project=$1 AND task=$2 AND file=$3', [
              p,
              t,
              file,
            ])
          }
        })
        notifyFiles(p)
        return { ok: true }
      },
    })
  await collect(db)
  let retry: Promise<void> | undefined
  const timer = setInterval(() => {
    retry ??= collect(db)
      .catch(() => console.warn('文件清理队列暂不可用，下次清理时重试'))
      .finally(() => {
        retry = undefined
      })
  }, 5 * 60_000)
  timer.unref()
  app.addHook('onClose', async () => {
    clearInterval(timer)
    await retry
  })
}
