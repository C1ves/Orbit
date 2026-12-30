import { execFileSync } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'
import { randomUUID } from 'node:crypto'
import { database, migrate } from '../apps/api/src/db.ts'
import { server } from '../apps/api/src/server.ts'
export async function fixture() {
  const password = randomUUID()
  const docker = (...args) =>
    execFileSync('docker', args, {
      encoding: 'utf8',
      env: { ...process.env, POSTGRES_PASSWORD: password },
    }).trim()
  // Linux browser CI keeps one network namespace for the serial suite.
  // Every fixture still owns its own PostgreSQL process, data and password.
  const network = process.env.ORBIT_TEST_DB_NETWORK
  if (network && !/^[0-9a-f]{64}$/.test(network)) throw Error('Invalid test network container ID')
  const id = docker(
    'run',
    '-d',
    '--rm',
    ...(network ? ['--network', 'container:' + network] : ['-p', '127.0.0.1::5432']),
    '-e',
    'POSTGRES_PASSWORD',
    'postgres:18',
  )
  const stop = () => docker('stop', '-t', '3', id)
  try {
    const port = () =>
      docker('port', network || id, '5432/tcp')
        .split(':')
        .at(-1)
    const f = {
      origins: [],
      // Match real HTTP clients. Fastify's default injection host is unrelated to the live address.
      inject(options) {
        return f.app.inject({
          ...options,
          headers: { host: new URL(f.address).host, ...options.headers },
        })
      },
      async start() {
        f.db = database('postgres://postgres:' + password + '@127.0.0.1:' + port() + '/postgres')
        for (let i = 0; i < 100; i++) {
          try {
            await f.db.query('select 1')
            break
          } catch {
            await delay(150)
          }
        }
        await migrate(f.db)
        f.app = await server(f.db, f.origins)
        f.address = await f.app.listen({ host: '127.0.0.1', port: 0 })
        f.origins.push(f.address)
      },
      async close() {
        await f.app.close()
        await f.db.end()
      },
      async restart() {
        await f.close()
        docker('restart', '-t', '3', id)
        await f.start()
      },
      async cleanup() {
        try {
          await f.close()
        } finally {
          stop()
        }
      },
    }
    await f.start()
    return f
  } catch (error) {
    stop()
    throw error
  }
}
