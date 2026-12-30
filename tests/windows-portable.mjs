// Exercise the ZIP exactly as distributed, without relying on SDK or installer artifacts.
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, writeFile, rm } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { releaseNames } from '@orbit/contracts'
import pkg from '../package.json' with { type: 'json' }

const { version } = pkg
const exec = promisify(execFile)
const root = fileURLToPath(new URL('../', import.meta.url))
const local = join(root, '.local')
const name = releaseNames(version).desktop
const packagePath = resolve(
  process.env.ORBIT_WINDOWS_PACKAGE ||
    (existsSync(join(local, name)) ? join(local, name) : join(root, 'dist', name)),
).replace(/\.zip$/i, '')

function verify(path) {
  const env = { ...process.env }
  delete env.NODE_TEST_CONTEXT
  delete env.ORBIT_API_TOKEN
  delete env.ORBIT_URL
  return exec(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-File',
      'clients/windows/Packaging/Test-Release.ps1',
      '-BasePath',
      path,
    ],
    { cwd: root, windowsHide: true, env, timeout: 150000 },
  )
}

test(
  'the Windows ZIP runs the bundled CLI and local desktop without installation',
  {
    skip: process.platform !== 'win32',
    timeout: 170000,
  },
  async () => {
    assert.equal(name, 'Orbit-' + version + '-win-x64.zip')
    for (const suffix of ['.msi', '-setup.exe']) {
      assert.ok(!existsSync(packagePath + suffix), 'unexpected installer for this release')
      assert.ok(!existsSync(packagePath + suffix + '.sha256'), 'unexpected installer checksum')
    }
    const { stdout } = await verify(packagePath + '.zip')
    assert.ok(stdout.includes('Portable ZIP verified: Orbit ' + version + ' ('))
    assert.match(stdout, /Windows host loads local assets/)
    console.log(stdout.trim())
  },
)

test(
  'portable validation rejects bad hashes and incomplete archives before launch',
  {
    skip: process.platform !== 'win32',
  },
  async () => {
    await mkdir(local, { recursive: true })
    const temp = await mkdtemp(join(local, 'portable-test-'))
    try {
      const file = join(temp, name)
      const emptyZip = Buffer.alloc(22)
      emptyZip.writeUInt32LE(0x06054b50)
      await writeFile(file, emptyZip)
      await writeFile(file + '.sha256', '0'.repeat(64) + '  ' + name + '\n')
      await assert.rejects(verify(file), /Invalid SHA-256/)
      const sum = createHash('sha256').update(emptyZip).digest('hex')
      await writeFile(file + '.sha256', sum + '  ' + name + '\n')
      await assert.rejects(verify(file), /Missing portable archive entry/)
    } finally {
      if (dirname(temp) === local && basename(temp).startsWith('portable-test-'))
        await rm(temp, { recursive: true, force: true })
    }
  },
)
