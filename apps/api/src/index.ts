import { originsFor } from './deployment.ts'
import { database, migrate } from './db.ts'
import { server } from './server.ts'
import { bootstrapAdmin } from './bootstrapAdmin.ts'
import { privateTerminal } from './security/terminal.ts'

const origins = originsFor(process.env)
const pool = database()
const host = process.env.HOST || '127.0.0.1'
if (process.env.ORBIT_AUTO_MIGRATE === '1') await migrate(pool)
const admin = await bootstrapAdmin(pool, process.env.ORBIT_ADMIN_PASSWORD_HASH, privateTerminal(host))
const app = await server(pool, origins)
const listen = await app.listen({ host, port: Number(process.env.PORT || 4310) })
const address = process.env.ORBIT_KEYS_DIR ? origins[0] : listen
console.log('Orbit       ' + address + '/')
console.log('平台管理    ' + address + '/admin')
console.log('管理员账号  admin')
const statuses = {
  active: '已设置密码',
  pending: '尚未激活，请在服务器私密终端设置密码',
  temporary: '临时密码已签发，仅在首次启动时显示一次',
  expired: '临时密码已使用或已过期，请通过本机重置',
  disabled: '账号已停用，重置密码不会恢复账号',
  unprivileged: '同名账号没有管理员权限，请由部署者核实角色',
  preset: '请使用部署者预设的密码',
}
if (admin.takePassword && privateTerminal(host)) {
  process.stdout.write('初始密码    ' + admin.takePassword() + '（仅显示一次，修改前一直有效）\n')
  process.stdout.write('请保存到密码管理器并清理终端回滚记录。\n')
} else console.log('账号状态    ' + statuses[admin.status])
console.log(
  '设置密码    ' +
    (process.env.ORBIT_KEYS_DIR ? 'docker compose exec app ' : '') +
    'npm run admin:password',
)
for (const signal of ['SIGINT', 'SIGTERM'] as const)
  process.once(signal, async () => {
    await app.close()
    await pool.end()
  })
