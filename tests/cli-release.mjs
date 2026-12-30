import assert from 'node:assert/strict'
import { execFile, spawnSync } from 'node:child_process'
import { createReadStream } from 'node:fs'
import { createHash } from 'node:crypto'
import { copyFile, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { join, resolve, dirname, basename } from 'node:path'
import { promisify } from 'node:util'
import { releaseNames } from '@orbit/contracts'
import { checkEntries } from '../scripts/verify-release.mjs'

// Exercise the artifacts a user downloads. Use only a private directory for
// temporary binaries, the Linux test mount, device profiles and runtime data.
if (process.platform !== 'win32')
  throw Error('请在启用了 Docker Linux 容器的 Windows x64 上验证两份 CLI 包')
const { version } = JSON.parse(await readFile(new URL('../package.json', import.meta.url)))
const names = releaseNames(version)
const folder = resolve(process.argv[2] || 'dist')
const base = resolve('.local')
await mkdir(base, { recursive: true })
const temp = await mkdtemp(join(base, 'verify-cli-'))
const run = promisify(execFile)
try {
  const linux = join(temp, 'input')
  await mkdir(linux)
  for (const kind of ['windows', 'linux']) {
    const name = names[kind]
    const file = join(folder, name)
    const hash = createHash('sha256')
    for await (const chunk of createReadStream(file)) hash.update(chunk)
    assert.equal(await readFile(file + '.sha256', 'utf8'), hash.digest('hex') + '  ' + name + '\n')
    const { stdout } = await run('tar', ['-tf', file], { windowsHide: true })
    const entries = stdout.trim().split(/\r?\n/)
    const executable = kind === 'windows' ? 'bin/orbit.exe' : 'bin/orbit'
    checkEntries(entries, kind)
    if (kind === 'windows')
      await run('tar', ['-xf', file, '-C', temp, executable], { windowsHide: true })
    else await copyFile(file, join(linux, name))
  }
  const env = {
    ...process.env,
    ORBIT_CLI_EXE: join(temp, 'bin', 'orbit.exe'),
    ORBIT_CLI_LINUX: join(linux, names.linux),
  }
  delete env.ORBIT_API_TOKEN
  delete env.ORBIT_URL
  const result = spawnSync(
    process.execPath,
    ['--test', '--test-concurrency=1', 'tests/cli-device.mjs', 'tests/device-roundtrip.mjs'],
    { stdio: 'inherit', env, windowsHide: true },
  )
  if (result.error) throw result.error
  process.exitCode = result.status ?? 1
} finally {
  if (dirname(temp) === base && basename(temp).startsWith('verify-cli-'))
    await rm(temp, { recursive: true, force: true, maxRetries: 6, retryDelay: 250 })
}
