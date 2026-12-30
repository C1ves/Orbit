import type { DB } from '../db.ts'
import { check, digest } from '../db.ts'
import { hashPassword, matchesPassword, newPassword } from '../password.ts'
import { invalidate } from './sessions.ts'

export const recoveryDigest = (uid: number, value: string) =>
  digest('password-recovery:' + uid + ':' + value)

export async function differentPassword(password: string, current: string, name: string) {
  newPassword(password, name)
  check(!(await matchesPassword(current, password)), 400, '新密码不能与原密码相同')
  return hashPassword(password)
}

// Caller holds the user row lock. Password changes never grant a role,
// re-enable a disabled account or silently remove an enrolled second factor.
export async function replacePassword(db: DB, uid: number, encoded: string, recovered = false) {
  await db.query(
    "UPDATE users SET password=$2,credential_state='active',credential_expires=NULL,credential_consumed=NULL WHERE id=$1",
    [uid, encoded],
  )
  await db.query(
    'UPDATE user_security SET password_changed=now(),recovery_digest=NULL,reset_expires=NULL,reset_completed=CASE WHEN $2 THEN now() ELSE reset_completed END WHERE uid=$1',
    [uid, recovered],
  )
  await invalidate(db, uid, true)
}
