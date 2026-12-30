// Produce a source-only self-hosting kit. No workspace-wide copy, deployment
// settings, database contents, upload volume or desktop profiles are included.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { lstat, mkdir, mkdtemp, readFile, writeFile, rm } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { basename, dirname, join } from 'node:path'
import { tmpdir } from 'node:os'

const root = fileURLToPath(new URL('../', import.meta.url))
const { version } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
const output = join(root, 'dist', 'Orbit-' + version + '-cloud.tar.gz')
const required = new Set([
  'LICENSE',
  'THIRD_PARTY_NOTICES.md',
  'THIRD_PARTY_NOTICES.en.md',
  'deploy/notices.mjs',
  '.dockerignore',
  '.env.example',
  'compose.yaml',
  'package.json',
  'package-lock.json',
  'tsconfig.json',
  'apps/api/package.json',
  'apps/api/tsconfig.json',
  'apps/web/package.json',
  'apps/web/index.html',
  'apps/web/src/en.json',
  'apps/web/src/server.en.json',
  'apps/web/tsconfig.json',
  'apps/web/vite.config.ts',
  'packages/contracts/package.json',
  'skills/orbit-collaboration/SKILL.md',
  'deploy/build.mjs',
  'deploy/init.sh',
  'deploy/maintenance.sh',
  'deploy/Dockerfile',
  'docs/DEPLOYMENT.md',
  'docs/DEPLOYMENT.en.md',
  'docs/FAQ.md',
  'docs/FAQ.en.md',
  'deploy/PREBUILT.md',
  'deploy/PREBUILT.en.md',
  'docs/AGENT.md',
  'docs/AGENT.en.md',
  'docs/AGENT-QUICKSTART.md',
  'docs/AGENT-QUICKSTART.en.md',
  'docs/CLI.md',
  'docs/CLI.en.md',
  'docs/PI.md',
  'docs/PI.en.md',
  'docs/WINDOWS.md',
  'docs/WINDOWS.en.md',
  'docs/PERMISSIONS.md',
  'docs/PERMISSIONS.en.md',
  'tests/pi-transport.test.mjs',
])
const include = [
  /^licenses\/[\w-]+\.txt$/,
  /^apps\/api\/src\/[\w/-]+\.ts$/,
  /^apps\/api\/sql\/\d{3}_[\w-]+\.sql$/,
  /^apps\/api\/skills\/[\w-]+\/SKILL\.md$/,
  /^apps\/web\/src\/[\w./-]+\.(?:ts|vue|css|webp|woff2|svg)$/,
  /^apps\/web\/public\/orbit\.svg$/,
  /^packages\/contracts\/[\w-]+\.ts$/,
]
function run(tool, args, input) {
  const child = spawnSync(tool, args, { cwd: root, input, encoding: 'utf8', windowsHide: true })
  if (child.error) throw child.error
  if (child.status !== 0) throw Error(tool + ' failed: ' + child.stderr)
  return child.stdout
}
const files = run('git', ['ls-files', '-z', '--cached'])
  .split('\0')
  .filter((file) => required.has(file) || include.some((pattern) => pattern.test(file)))
  .sort()
for (const file of required) if (!files.includes(file)) throw Error('Missing ' + file)
for (const file of files) {
  const stat = await lstat(join(root, file))
  if (!stat.isFile() || file.includes('..') || file.includes('/.')) throw Error('Invalid path ' + file)
  if (/\.(?:sh|sql)$/.test(file) && (await readFile(join(root, file))).includes(13))
    throw Error('Use LF line endings in ' + file)
}
await mkdir(join(root, 'dist'), { recursive: true })
// A Windows tar invocation would record 0666 for files, and omit parent
// directories. A private Git tree emits 0644 files and 0755 directories on
// every platform, even when the installer extracts with a restrictive umask.
const isolated = await mkdtemp(join(tmpdir(), 'orbit-pack-'))
try {
  run('git', ['init', '--quiet', '--bare', isolated])
  const repo = [
    '--git-dir=' + isolated,
    '--work-tree=' + root,
    '-c',
    'core.autocrlf=false',
    '-c',
    'core.filemode=false',
    '-c',
    'tar.umask=0022',
  ]
  run(
    'git',
    [...repo, 'add', '--force', '--pathspec-from-file=-', '--pathspec-file-nul'],
    files.join('\0') + '\0',
  )
  const tree = run('git', [...repo, 'write-tree']).trim()
  // A tree has no timestamp. Use a fixed one so repeated builds from the same
  // files still match the copy included in the offline kit.
  run('git', [
    ...repo,
    'archive',
    '--format=tar.gz',
    '--mtime=2000-01-01T00:00:00Z',
    '--output=' + output,
    tree,
  ])
} finally {
  if (dirname(isolated) === tmpdir()) await rm(isolated, { recursive: true, force: true })
}
const contents = run('tar', ['-tzf', output])
  .trim()
  .split(/\r?\n/)
  .filter((name) => !name.endsWith('/'))
  .sort()
if (JSON.stringify(contents) !== JSON.stringify(files)) throw Error('Cloud archive content mismatch')
const hash = createHash('sha256')
for await (const chunk of createReadStream(output)) hash.update(chunk)
const line = hash.digest('hex') + '  ' + basename(output)
await writeFile(output + '.sha256', line + '\n')
console.log(files.length + ' files · ' + output + '\n' + line)
