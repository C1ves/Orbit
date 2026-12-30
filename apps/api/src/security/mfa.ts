import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { Secret, TOTP } from 'otpauth'
import { check, digest, many, Problem, type DB } from '../db.ts'

export function mfaAvailable() {
  const text = process.env.ORBIT_MFA_KEY?.trim() || ''
  if (!/^[A-Za-z0-9+/]{43}=$/.test(text)) return false
  const key = Buffer.from(text, 'base64')
  const pi = Buffer.from(process.env.PI_MASTER_KEY?.trim() || '', 'base64')
  return key.length === 32 && key.toString('base64') === text && !key.equals(pi)
}
function key() {
  check(mfaAvailable(), 503, '请部署者检查独立的 ORBIT_MFA_KEY 配置')
  return Buffer.from(process.env.ORBIT_MFA_KEY!.trim(), 'base64')
}
const aad = (uid: number) => Buffer.from('Orbit TOTP v1/' + uid)
function seal(uid: number, secret: string) {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key(), iv)
  cipher.setAAD(aad(uid))
  const sealed = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()])
  return Buffer.concat([iv, cipher.getAuthTag(), sealed])
}
function unseal(uid: number, bytes: Buffer) {
  const master = key()
  try {
    const decipher = createDecipheriv('aes-256-gcm', master, bytes.subarray(0, 12))
    decipher.setAAD(aad(uid))
    decipher.setAuthTag(bytes.subarray(12, 28))
    return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString('utf8')
  } catch {
    throw new Problem(503, '验证器不可用，请联系部署者核对密钥')
  }
}
function checkTotp(uid: number, encrypted: Buffer, token: string, last?: string | null) {
  const totp = new TOTP({ secret: unseal(uid, encrypted) })
  const timestamp = Date.now()
  const delta = totp.validate({
    token,
    timestamp,
    window: 1,
    afterCounter: last == null ? null : Number(last),
  })
  check(delta !== null, 403, '验证码无效或已使用，请尝试下一组')
  return totp.counter({ timestamp }) + delta
}
const backupDigest = (uid: number, value: string) => digest('mfa:' + uid + ':' + value)
export async function consumeFactor(db: DB, uid: number, factor?: string) {
  check(factor, 403, '请输入动态验证码或备用码')
  const [state] = await many(
    db,
    'SELECT mfa_secret,mfa_last FROM user_security WHERE uid=$1 FOR UPDATE',
    uid,
  )
  check(state?.mfa_secret, 403, '请重新验证身份')
  if (/^\d{6}$/.test(factor)) {
    const counter = checkTotp(uid, state.mfa_secret, factor, state.mfa_last)
    await db.query('UPDATE user_security SET mfa_last=$2 WHERE uid=$1', [uid, counter])
    return 'totp'
  }
  const used = await db.query('DELETE FROM mfa_backups WHERE uid=$1 AND digest=$2', [
    uid,
    backupDigest(uid, factor),
  ])
  check(used.rowCount, 403, '验证码无效或已使用')
  return 'backup'
}

export async function issueBackups(db: DB, uid: number) {
  const codes = Array.from({ length: 8 }, () => 'mfa-' + randomBytes(16).toString('base64url'))
  await db.query('DELETE FROM mfa_backups WHERE uid=$1', [uid])
  await db.query('INSERT INTO mfa_backups(uid,digest) SELECT $1,unnest($2::text[])', [
    uid,
    codes.map((code) => backupDigest(uid, code)),
  ])
  return { codes }
}

export async function startEnrollment(db: DB, uid: number, name: string, binding: string) {
  const totp = new TOTP({ issuer: 'Orbit', label: name, secret: new Secret({ size: 20 }) })
  const secret = totp.secret.base32
  const [row] = await many(
    db,
    "INSERT INTO auth_enrollments(uid,binding,secret,expires) VALUES($1,$2,$3,now()+interval '5 minutes') " +
      'ON CONFLICT(uid) DO UPDATE SET binding=excluded.binding,secret=excluded.secret,expires=excluded.expires RETURNING expires',
    uid,
    binding,
    seal(uid, secret),
  )
  return { secret, uri: totp.toString(), expires: row.expires }
}

export async function confirmEnrollment(db: DB, uid: number, binding: string, factor: string) {
  const [entry] = await many(
    db,
    'DELETE FROM auth_enrollments WHERE uid=$1 AND binding=$2 AND expires>clock_timestamp() RETURNING secret',
    uid,
    binding,
  )
  check(entry, 400, '绑定请求已过期，请重新开始')
  const counter = checkTotp(uid, entry.secret, factor)
  const changed = await db.query(
    'UPDATE user_security SET mfa_secret=$2,mfa_last=$3 WHERE uid=$1 AND mfa_secret IS NULL',
    [uid, entry.secret, counter],
  )
  check(changed.rowCount, 409, '已绑定验证器')
  return issueBackups(db, uid)
}
