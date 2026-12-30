import './deployment.ts'
import pg from 'pg'
import { readFile, readdir } from 'node:fs/promises'
import { createHash } from 'node:crypto'
export type DB = pg.Pool | pg.PoolClient
export function database(
  connectionString = process.env.DATABASE_URL || 'postgres://orbit:orbit_local@127.0.0.1:55432/orbit',
) {
  const pool = new pg.Pool({ connectionString, connectionTimeoutMillis: 4000, statement_timeout: 10000 })
  pool.on('error', (err) => console.error('Database connection', err.message))
  return pool
}
export class Problem extends Error {
  statusCode: number
  constructor(code: number, message: string) {
    super(message)
    this.statusCode = code
  }
}
export function check(ok: unknown, code = 404, message = '内容不存在或不可访问'): asserts ok {
  if (!ok) throw new Problem(code, message)
}
export async function one(db: DB, sql: string, args: unknown[] = []) {
  const { rows } = await db.query(sql, args)
  check(rows.length)
  return rows[0]
}
export async function many(db: DB, sql: string, ...args: unknown[]) {
  return (await db.query(sql, args)).rows
}
export async function transaction<T>(pool: pg.Pool, run: (c: pg.PoolClient) => Promise<T>) {
  const c = await pool.connect()
  try {
    await c.query('BEGIN')
    const result = await run(c)
    await c.query('COMMIT')
    return result
  } catch (error) {
    await c.query('ROLLBACK')
    throw error
  } finally {
    c.release()
  }
}
export const digest = (value: string) => createHash('sha256').update(value).digest('hex')
// The first Windows rollout of 009 ended with a single CRLF. Derive each
// historical digest from the current SQL, so a changed statement still fails.
function matchesMigration(file: string, sql: string, known: string) {
  return (
    known === digest(sql) ||
    known === digest(sql.replaceAll('\n', '\r\n')) ||
    (file === '009_security.sql' && known === digest(sql.replace(/\n$/, '\r\n')))
  )
}

export async function migrate(pool: pg.Pool) {
  const root = new URL('../sql/', import.meta.url)
  await transaction(pool, async (c) => {
    // Backfills can be much slower than interactive queries on small servers.
    await c.query("SET LOCAL statement_timeout = '15min'")
    await c.query('SELECT pg_advisory_xact_lock(74187382)')
    await c.query(
      'CREATE TABLE IF NOT EXISTS migrations(name text PRIMARY KEY,digest text NOT NULL, applied timestamptz DEFAULT now())',
    )
    for (const file of (await readdir(root)).filter((n) => n.endsWith('.sql')).sort()) {
      const sql = (await readFile(new URL(file, root), 'utf8')).replaceAll('\r\n', '\n')
      const [known] = await many(c, 'SELECT digest FROM migrations WHERE name=$1', file)
      if (known) {
        check(matchesMigration(file, sql, known.digest), 500, '已执行的迁移被修改 ' + file)
        continue
      }
      await c.query(sql)
      await c.query('INSERT INTO migrations(name,digest) VALUES ($1,$2)', [file, digest(sql)])
    }
  })
}
