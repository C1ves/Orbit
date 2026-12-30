import { z } from 'zod'
import { type DB, check, one, transaction } from './db.ts'
import { type Context, param, writeMember, once, key } from './context.ts'
import { lock } from './taskWrites.ts'
export const comment = z.object({ body: z.string().trim().min(1).max(4000) })
export async function addComment(c: DB, p: number, t: number, uid: number, body: string) {
  await lock(c, p, t)
  return one(c, 'INSERT INTO comments(task,author,body) VALUES($1,$2,$3) RETURNING id', [t, uid, body])
}
export function comments({ app, db, notify }: Context, item: string) {
  app.post(item + '/comments', async (req) => {
    const p = param(req),
      uid = req.user.id,
      t = param(req, 't')
    const body = comment.extend({ key }).parse(req.body)
    const result = await transaction(db, async (c) => {
      await writeMember(c, p, uid, false, req.sid)
      return once(c, p, uid, 'comment/' + t, body, () => addComment(c, p, t, uid, body.body))
    })
    notify(p, t, req.headers['x-orbit-tab'])
    return result
  })
  for (const method of ['PATCH', 'DELETE'] as const)
    app.route({
      method,
      url: item + '/comments/:c',
      async handler(req) {
        const p = param(req),
          t = param(req, 't'),
          uid = req.user.id
        await transaction(db, async (c) => {
          await writeMember(c, p, uid, false, req.sid)
          await lock(c, p, t)
          const args = [param(req, 'c'), t, uid]
          const result =
            method === 'DELETE'
              ? await c.query('DELETE FROM comments WHERE id=$1 AND task=$2 AND author=$3', args)
              : await c.query(
                  'UPDATE comments SET body=$4,edited=now() WHERE id=$1 AND task=$2 AND author=$3',
                  [...args, comment.parse(req.body).body],
                )
          check(result.rowCount, 403, '仅作者可以修改自己的评论')
        })
        notify(p, t, req.headers['x-orbit-tab'])
        return { ok: true }
      },
    })
}
