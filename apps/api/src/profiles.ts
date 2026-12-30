import { createCanvas, loadImage } from '@napi-rs/canvas'
import { z } from 'zod'
import { nicknameRule, validNickname, validSignature } from '@orbit/contracts'
import { type Context, id, identity, param } from './context.ts'
import { check, many, one, Problem, transaction } from './db.ts'
import { audit, onFailure, userEvent } from './security/audit.ts'
import { throttle } from './security/limits.ts'

export const personFields = `u.id,u.name,coalesce(u.nickname,u.name) AS nickname,
  u.avatar IS NOT NULL AS "hasAvatar",u.profile_version AS "profileVersion"`

const visible = `u.id=$2 AND NOT u.disabled AND u.credential_state='active'
  AND (u.id=$1 OR EXISTS (
    SELECT FROM direct_pairs d WHERE d.low_uid=least($1,u.id) AND d.high_uid=greatest($1,u.id) AND d.friends
  ) OR EXISTS (
    SELECT FROM project_members viewer JOIN project_members other USING (project)
    JOIN projects p ON p.id=viewer.project AND p.deleted_at IS NULL
    WHERE viewer.uid=$1 AND other.uid=u.id AND viewer.left_at IS NULL AND other.left_at IS NULL
  ))`
const input = z.strictObject({
  profileVersion: id,
  nickname: z.string().trim(),
  signature: z.string().trim(),
  avatar: z.base64().max(360000).nullable().optional(),
})

// Accept only a bounded PNG crop from the client. Decode the pixels and rebuild
// a static avatar without metadata or active content. Never fetch an image URL.
async function portrait(raw: string) {
  const bytes = Buffer.from(raw, 'base64')
  check(
    bytes.length >= 33 &&
      bytes.length <= 270000 &&
      bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) &&
      bytes.readUInt32BE(8) === 13 &&
      bytes.toString('ascii', 12, 16) === 'IHDR' &&
      bytes.readUInt32BE(16) === 256 &&
      bytes.readUInt32BE(20) === 256,
    400,
    '头像需要 256 × 256 的 PNG 图片',
  )
  try {
    const image = await loadImage(bytes)
    if (image.width !== 256 || image.height !== 256) throw Error()
    const canvas = createCanvas(256, 256)
    canvas.getContext('2d').drawImage(image, 0, 0)
    return await canvas.encode('webp', 88)
  } catch {
    throw new Problem(400, '头像图片无法读取')
  }
}
export function profiles(ctx: Context) {
  const { app, db } = ctx
  app.get('/api/profiles/:uid', async (req) =>
    one(
      db,
      `SELECT ${personFields},u.signature,
      (SELECT coalesce(json_agg(json_build_object(
       'id',p.id,'name',p.name,'archived',p.archived IS NOT NULL,
       'role',CASE WHEN u.id=p.owner THEN 'owner' ELSE theirs.role END
       ) ORDER BY p.archived IS NOT NULL,p.id DESC),'[]')
       FROM project_members mine JOIN project_members theirs USING(project)
       JOIN projects p ON p.id=mine.project AND p.deleted_at IS NULL
       WHERE mine.uid=$1 AND mine.left_at IS NULL AND theirs.uid=u.id AND theirs.left_at IS NULL
      ) AS projects
    FROM users u WHERE ${visible}`,
      [req.user.id, param(req, 'uid')],
    ),
  )
  app.get('/api/profiles/:uid/avatar', async (req, reply) => {
    const row = await one(
      db,
      `SELECT u.avatar FROM users u WHERE ${visible}
     AND u.avatar IS NOT NULL AND u.profile_version=$3`,
      [req.user.id, param(req, 'uid'), id.parse(Number((req.query as { v?: string }).v))],
    )
    return reply
      .type('image/webp')
      .header('Cross-Origin-Resource-Policy', 'same-origin')
      .send(row.avatar)
  })
  app.patch('/api/account/profile', async (req) => {
    const uid = req.user.id
    throttle(req, 'profile', uid, 24)
    const event = userEvent(req, '编辑个人资料', uid)
    return onFailure(db, event, async () => {
      const body = input.parse(req.body)
      check(validNickname(body.nickname), 400, nicknameRule)
      check(validSignature(body.signature), 400, '签名最多 140 个字符')
      const avatar = typeof body.avatar === 'string' ? await portrait(body.avatar) : null
      const { row, projects } = await transaction(db, async (c) => {
        await one(c, 'SELECT id FROM users WHERE id=$1 FOR UPDATE', [uid])
        check((await identity(c, req.sid, true)).id === uid, 401)
        const [row] = await many(
          c,
          `UPDATE users u SET nickname=$2,signature=$3,
        avatar=CASE WHEN $4 THEN $5::bytea ELSE u.avatar END,profile_version=u.profile_version+1
        WHERE u.id=$1 AND u.profile_version=$6 AND NOT u.disabled AND u.credential_state='active'
        RETURNING ${personFields},u.signature`,
          uid,
          body.nickname,
          body.signature,
          body.avatar !== undefined,
          avatar,
          body.profileVersion,
        )
        check(row, 409, '个人资料已在其他设备更新，请重新载入')
        await audit(c, {
          ...event,
          details: { avatarChanged: body.avatar !== undefined, version: row.profileVersion },
        })
        return {
          row,
          projects: await many(
            c,
            'SELECT project FROM project_members JOIN projects p ON p.id=project WHERE uid=$1 AND left_at IS NULL AND p.deleted_at IS NULL',
            uid,
          ),
        }
      })
      for (const { project } of projects) ctx.notifyProfiles(project)
      return row
    })
  })
}
