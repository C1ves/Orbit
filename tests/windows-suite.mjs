import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { spawnSync } from 'node:child_process'

if (process.platform !== 'win32') throw Error('请在 Windows 上运行真实桌面端验收')
const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url)))
const name = 'Orbit-' + version + '-win-x64'
const root = resolve(
  process.argv[2] ||
    process.env.ORBIT_WINDOWS_PACKAGE ||
    (existsSync('.local/' + name + '/Orbit.Desktop.exe') ? '.local/' : 'dist/') + name,
).replace(/\.zip$/i, '')
const desktop = process.env.ORBIT_DESKTOP_EXE || resolve(root, 'Orbit.Desktop.exe')
const cli = process.env.ORBIT_CLI_EXE || resolve(root, 'cli/orbit.exe')
for (const file of [desktop, cli]) {
  if (!existsSync(file)) throw Error('请先运行 npm run build:windows，缺少 ' + file)
}
const suite = [
  'portable',
  'desktop',
  'language',
  'canvas',
  'resources',
  'access',
  'recovery',
  'copies',
  'home',
  'notifications',
  'messages',
  'friends',
  'cli',
].map((key) => 'tests/windows-' + key + '.mjs')
const result = spawnSync(process.execPath, ['--test', '--test-concurrency=1', ...suite], {
  stdio: 'inherit',
  env: {
    ...process.env,
    ORBIT_WINDOWS_PACKAGE: root,
    ORBIT_WINDOWS_EXE: desktop,
    ORBIT_DESKTOP_EXE: desktop,
    ORBIT_CLI_EXE: cli,
  },
})
if (result.error) throw result.error
process.exitCode = result.status ?? 1
