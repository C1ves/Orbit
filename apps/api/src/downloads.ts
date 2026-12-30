import { createHash } from 'node:crypto'
import { constants, type Stats } from 'node:fs'
import { lstat, open, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { releaseNames, type ReleaseKind, type ReleaseManifest } from '@orbit/contracts'
import { check } from './db.ts'
import { rangeOf } from './files/storage.ts'

const { version } = JSON.parse(await readFile(new URL('../../../package.json', import.meta.url), 'utf8'))
const names = releaseNames(version)
const key = (stat: Stats) => [stat.dev, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs].join('/')
async function artifact(path: string, limit: number) {
  const stat = await lstat(path)
  check(stat.isFile() && stat.size > 0 && stat.size <= limit)
  const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
  try {
    check(key(await file.stat()) === key(stat))
    return { file, stat }
  } catch (e) {
    await file.close()
    throw e
  }
}

// The release directory is read-only, outside both the user upload volume
// and the Web root. Only exact package names for this server version qualify.
async function register(app: FastifyInstance, dir: string, name: string) {
  const path = join(dir, name)
  const manifest = await artifact(path + '.sha256', 512)
  const line = await manifest.file.readFile('utf8').finally(() => manifest.file.close())
  const sha256 = line.trim().slice(0, 64).toLowerCase()
  check(/^[a-f0-9]{64}$/.test(sha256) && line.trim().slice(64) === '  ' + name)
  const { file, stat } = await artifact(path, 512 * 1024 * 1024)
  const hash = createHash('sha256')
  try {
    for await (const chunk of file.createReadStream({ autoClose: false })) hash.update(chunk)
    check(hash.digest('hex') === sha256 && key(await file.stat()) === key(stat))
  } finally {
    await file.close()
  }
  const url = '/downloads/' + name
  const etag = '"' + sha256 + '"'
  app.get(url + '.sha256', async (_req, reply) =>
    reply
      .header('Content-Disposition', 'attachment; filename="' + name + '.sha256"')
      .type('text/plain')
      .send(sha256 + '  ' + name + '\n'),
  )
  async function serve(req: FastifyRequest, reply: FastifyReply) {
    const header = (!req.headers['if-range'] || req.headers['if-range'] === etag) && req.headers.range
    const range = header ? rangeOf(header, stat.size) : undefined
    if (header && !range)
      return reply
        .code(416)
        .header('Content-Range', 'bytes */' + stat.size)
        .send()
    const current = await artifact(path, stat.size).catch(() => undefined)
    check(current)
    if (key(current.stat) !== key(stat)) {
      await current.file.close()
      check(false, 404)
    }
    reply
      .header('Content-Disposition', 'attachment; filename="' + name + '"')
      .header('Accept-Ranges', 'bytes')
      .header('X-Orbit-SHA256', sha256)
      .header('ETag', etag)
      .header('Cache-Control', 'public, max-age=0, must-revalidate')
      .header('Content-Security-Policy', "default-src 'none'; sandbox")
      .header('Content-Length', range ? range.end - range.start + 1 : stat.size)
      .type('application/octet-stream')
    if (range)
      reply.code(206).header('Content-Range', 'bytes ' + range.start + '-' + range.end + '/' + stat.size)
    if (req.method === 'HEAD') {
      await current.file.close()
      return reply.send()
    }
    return reply.send(current.file.createReadStream(range))
  }
  app.head(url, serve)
  app.get(url, { exposeHeadRoute: false }, serve)
  return { bytes: stat.size, sha256 }
}

export async function downloads(app: FastifyInstance, dir = process.env.ORBIT_RELEASES) {
  const manifest: ReleaseManifest = { version, packages: {} }
  if (dir)
    for (const kind of Object.keys(names) as ReleaseKind[]) {
      try {
        manifest.packages[kind] = await register(app, dir, names[kind])
      } catch (error) {
        // A missing or corrupt optional package must not interrupt the team.
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
          console.warn('客户端发行包校验未通过', names[kind])
      }
    }
  app.get('/downloads/manifest.json', async (_req, reply) =>
    reply.header('Cache-Control', 'no-store').send(manifest),
  )
}
