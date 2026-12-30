import { database, migrate } from './db.ts'
const db = database()
try {
  await migrate(db)
  console.log('Orbit 数据库迁移完成')
} finally {
  await db.end()
}
