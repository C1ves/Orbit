import { createInterface } from 'node:readline/promises'
import { passwordLengthLabel } from '@orbit/contracts'
import { Writable } from 'node:stream'
import { database, check, many, Problem, transaction } from './db.ts'
import { hashPassword, matchesPassword, newPassword } from './password.ts'
import { audit, onFailure } from './security/audit.ts'
import { replacePassword } from './security/passwords.ts'

// Do not accept secrets in arguments or print them to a pipe. The dummy
// output stream also suppresses readline redisplay and terminal echo.
async function readSecret() {
  check(
    process.stdin.isTTY && process.stdout.isTTY && process.stderr.isTTY,
    400,
    '请在本机交互式终端运行',
  )
  const reader = createInterface({
    input: process.stdin,
    output: new Writable({
      write(_chunk, _encoding, done) {
        done()
      },
    }),
    terminal: true,
  })
  async function prompt(label: string) {
    process.stderr.write(label)
    const value = await reader.question('')
    process.stderr.write('\n')
    return value
  }
  try {
    const password = newPassword(
      await prompt('输入 admin 新密码（不回显，' + passwordLengthLabel + '） '),
      'admin',
    )
    check(password === (await prompt('再次输入密码 ')), 400, '两次输入不一致')
    return password
  } finally {
    reader.close()
  }
}
async function run() {
  const args = process.argv.slice(2)
  check(
    !args.length || (args.length === 1 && args[0] === '--hash'),
    400,
    '仅支持无参数交互重置或 --hash',
  )
  const password = await readSecret()
  const encoded = await hashPassword(password)
  if (args.length) {
    process.stdout.write("ORBIT_ADMIN_PASSWORD_HASH='" + encoded + "'\n")
    return
  }
  const db = database()
  const event = { source: 'cli', entity: 'user', action: '本地重置管理员密码', reason: '部署者核验' }
  try {
    await onFailure(db, event, () =>
      transaction(db, async (c) => {
        const [user] = await many(
          c,
          "SELECT id,password FROM users WHERE lower(name)='admin' AND (reserved OR admin) FOR UPDATE",
        )
        check(user, 409, '没有匹配的系统管理员账号，请先核实账号身份')
        check(!(await matchesPassword(user.password, password)), 400, '新密码不能与原密码相同')
        await replacePassword(c, user.id, encoded)
        await audit(c, { ...event, target: user.id })
      }),
    )
    console.log('admin 密码已更新，原有会话与 Agent 授权已失效。')
  } finally {
    await db.end()
  }
}
try {
  await run()
} catch (error) {
  console.error(error instanceof Problem ? error.message : '操作失败，请检查终端、数据库连接和迁移状态')
  process.exitCode = 1
}
