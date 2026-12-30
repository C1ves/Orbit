import { randomBytes } from 'node:crypto'
import type pg from 'pg'
import { many, transaction } from './db.ts'
import { hashPassword, usablePasswordHash } from './password.ts'
import { audit } from './security/audit.ts'

type Status = 'active' | 'pending' | 'temporary' | 'expired' | 'disabled' | 'unprivileged' | 'preset'
type Bootstrap = { status: Status; takePassword?: () => string | undefined }
function existing(row: pg.QueryResultRow): Bootstrap {
  if (!row.admin) return { status: 'unprivileged' }
  if (row.disabled) return { status: 'disabled' }
  if (row.credential_state === 'temporary' && !row.available) return { status: 'expired' }
  return { status: row.credential_state }
}
const lookup =
  "SELECT admin,disabled,credential_state,credential_consumed IS NULL AND credential_expires>clock_timestamp() AS available FROM users WHERE lower(name)='admin'"

// Only the process that won the insert can claim the one-shot local output.
// The default path (including server() in tests) never creates a login secret.
export async function bootstrapAdmin(
  pool: pg.Pool,
  initialHash = process.env.ORBIT_ADMIN_PASSWORD_HASH,
  interactive = false,
): Promise<Bootstrap> {
  const [prior] = await many(pool, lookup)
  if (prior) return existing(prior)
  const configured = initialHash?.trim()
  if (initialHash) {
    if (!configured?.startsWith('$argon2id$'))
      throw Error('ORBIT_ADMIN_PASSWORD_HASH 必须是 Argon2id 哈希')
    if (!(await usablePasswordHash(configured))) throw Error('ORBIT_ADMIN_PASSWORD_HASH 格式无效')
  }
  let secret = !configured && interactive ? randomBytes(24).toString('base64url') : undefined
  const password = configured || (await hashPassword(secret || randomBytes(32).toString('base64url')))
  const state = configured || secret ? 'active' : 'pending'
  return transaction(pool, async (db) => {
    const [user] = await many(
      db,
      "INSERT INTO users(name,password,admin,reserved,credential_state) VALUES('admin',$1,true,true,$2) " +
        'ON CONFLICT (lower(name)) DO NOTHING RETURNING id',
      password,
      state,
    )
    if (!user) return existing((await many(db, lookup))[0])
    await db.query(
      'INSERT INTO user_security(uid,password_changed) VALUES($1,CASE WHEN $2 THEN now() END)',
      [user.id, state === 'active'],
    )
    await audit(db, {
      action: '初始化平台管理员 #' + user.id,
      source: 'bootstrap',
      entity: 'user',
      target: user.id,
      details: { generated: !!secret, preset: !!configured },
    })
    if (!secret) return { status: configured ? 'preset' : 'pending' }
    return {
      status: 'active',
      takePassword: () => {
        const value = secret
        secret = undefined
        return value
      },
    }
  })
}
