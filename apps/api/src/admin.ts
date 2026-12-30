import { createInterface } from 'node:readline/promises'
import { database, check, Problem } from './db.ts'
import { manageLocally } from './security/management.ts'
import { id } from './context.ts'

const [target, op = 'grant'] = process.argv.slice(2)
const db = database()
try {
  const parsed = id.safeParse(Number(target))
  check(
    process.argv.length <= 4 &&
      parsed.success &&
      (op === 'grant' || op === 'revoke' || op === 'reset-mfa'),
    400,
    '使用 npm run admin -- 用户ID [grant|revoke|reset-mfa]',
  )
  const uid = parsed.data
  if (op === 'reset-mfa') {
    check(process.stdin.isTTY && process.stdout.isTTY, 400, '多因素恢复仅限服务器上的交互终端')
    const reader = createInterface({ input: process.stdin, output: process.stdout })
    try {
      const expected = 'RESET MFA #' + uid
      const confirmation = await reader.question(
        '请先独立核验本人身份。将清除验证器和备用码，并撤销所有会话与 Agent 授权。确认请输入 ' +
          expected +
          '：',
      )
      check(confirmation === expected, 400, '已取消')
    } finally {
      reader.close()
    }
  }
  await manageLocally(db, uid, op)
  console.log('已完成账号 #' + uid + ' 的 ' + op + ' 操作，原会话已失效。')
} catch (error) {
  console.error(error instanceof Problem ? error.message : '操作失败，请检查数据库连接和迁移状态')
  process.exitCode = 1
} finally {
  await db.end()
}
