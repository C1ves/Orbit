// Verify the files downloaded by end users. No SDK or npm installation needed.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { lstat, readFile, readdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { releaseNames } from '../packages/contracts/releases.ts'
import pkg from '../package.json' with { type: 'json' }

const { version } = pkg
assert.match(version, /^\d+\.\d+\.\d+$/)
const name = 'Orbit-' + version
const archives = {
  ...releaseNames(version),
  source: name + '-cloud.tar.gz',
  images: name + '-cloud-linux-amd64.tar.gz',
}
const groups = {
  all: Object.keys(archives),
  clients: ['desktop', 'windows', 'linux'],
  win: ['desktop', 'windows'],
  cloud: ['source', 'images'],
  source: ['source'],
  linux: ['linux'],
}

export function checkEntries(entries, kind) {
  const base = kind === 'images' ? name + '-cloud-linux-amd64/' : ''
  const seen = new Set()
  for (const path of entries) {
    assert.ok(path.startsWith(base), 'Unexpected package root: ' + path)
    const item = path.slice(base.length).replace(/\/$/, '')
    assert.ok(/^[\w.+~/\-]+$/.test(item), 'Unexpected path: ' + path)
    assert.ok(!item.split('/').some((s) => ['', '.', '..'].includes(s)), 'Unsafe path: ' + path)
    assert.ok(!seen.has(item.toLowerCase()), 'Duplicate path: ' + item)
    seen.add(item.toLowerCase())
    assert.doesNotMatch(
      item,
      /(?:^|\/)(?:\.git|\.local|node_modules|test-results|\.env(?!\.example$))(?:[./]|$)|\.(?:pfx|pem|key|db|log|map|pdb|msi|dump)$/i,
    )
    if (/\.(?:exe|dll|cmd|bat|ps1)$/i.test(item)) {
      const allowed = { desktop: ['Orbit.Desktop.exe', 'cli/orbit.exe'], windows: ['bin/orbit.exe'] }
      assert.ok(allowed[kind]?.includes(item), 'Unexpected executable: ' + item)
    }
  }
  const guides = (...paths) => paths.flatMap((path) => [path + '.md', path + '.en.md'])
  const cloudGuides = guides(
    'deploy/PREBUILT',
    'docs/AGENT',
    'docs/AGENT-QUICKSTART',
    'docs/CLI',
    'docs/DEPLOYMENT',
    'docs/FAQ',
    'docs/PERMISSIONS',
    'docs/PI',
    'docs/WINDOWS',
  )
  const cli = [
    ...guides('docs/AGENT', 'docs/CLI'),
    'licenses/DotNet-LICENSE.txt',
    'licenses/DotNet-THIRD-PARTY-NOTICES.txt',
    'licenses/ProtectedData.txt',
  ]
  const required = {
    desktop: [
      'Orbit.Desktop.exe',
      'cli/orbit.exe',
      'default-server.txt',
      'QuickStart.txt',
      'web/index.html',
      'web/orbit.svg',
      ...guides('docs/WINDOWS', 'docs/CLI', 'docs/AGENT'),
      'licenses/Web.txt',
      'licenses/WebView2/LICENSE.txt',
      'licenses/WebView2/NOTICE.txt',
      'licenses/Microsoft.NETCore.App.Runtime.win-x64.txt',
      'licenses/Microsoft.WindowsDesktop.App.Runtime.win-x64.txt',
    ],
    windows: ['bin/orbit.exe', ...cli],
    linux: ['bin/orbit', ...cli],
    source: [
      'package.json',
      'package-lock.json',
      '.env.example',
      'compose.yaml',
      'deploy/Dockerfile',
      'deploy/init.sh',
      'deploy/maintenance.sh',
      'deploy/notices.mjs',
      ...cloudGuides,
      'apps/api/sql/029_personal_materials.sql',
      'apps/api/sql/030_project_upload_limit.sql',
      'apps/web/src/en.json',
      'apps/web/src/server.en.json',
    ],
    images: [
      'images.tar',
      'compose.yaml',
      'SHA256SUMS',
      ...guides('README'),
      ...cloudGuides,
      'licenses/Node.txt',
      'licenses/Web.txt',
      'licenses/Api.txt',
      'licenses/app-packages.txt',
      'licenses/postgres-packages.txt',
      'licenses/app-copyright.txt',
      'licenses/postgres-copyright.txt',
      'source/' + archives.source,
      'source/' + archives.source + '.sha256',
    ],
  }
  const expected = ['LICENSE', ...guides('THIRD_PARTY_NOTICES'), ...required[kind]]
  for (const path of expected) assert.ok(entries.includes(base + path), 'Missing ' + path)
  if (kind === 'windows' || kind === 'linux') assert.deepEqual([...entries].sort(), expected.sort())
  if (kind === 'desktop')
    for (const path of entries)
      assert.ok(
        expected.includes(path) ||
          /^web\/assets\/[\w.-]+\.(?:js|mjs|css|woff2|webp|png|svg|wasm)$/.test(path),
        path,
      )
}

export async function verify(folder, group = 'all') {
  assert.ok(Object.hasOwn(groups, group), 'Unknown release group')
  const kinds = groups[group]
  const files = kinds.flatMap((k) => [archives[k], archives[k] + '.sha256'])
  if (group === 'all')
    assert.deepEqual((await readdir(folder)).sort(), files.sort(), 'Unexpected release files')
  let sourceDigest
  for (const kind of kinds) {
    const file = archives[kind]
    const path = join(folder, file)
    const stat = await lstat(path)
    assert.ok(stat.isFile() && stat.size > 0 && stat.size < 2 * 1024 ** 3, file)
    assert.ok((await lstat(path + '.sha256')).isFile())
    const hash = createHash('sha256')
    for await (const bytes of createReadStream(path)) hash.update(bytes)
    const digest = hash.digest('hex')
    assert.equal(await readFile(path + '.sha256', 'utf8'), digest + '  ' + file + '\n', file)
    const run = (tool, ...args) =>
      execFileSync(tool, args, {
        encoding: 'utf8',
        windowsHide: true,
        maxBuffer: 8 * 1024 ** 2,
      })
    const unzip = file.endsWith('.zip') && process.platform !== 'win32'
    const listing = unzip ? run('unzip', '-Z1', path) : run('tar', '-tf', path)
    const entries = listing.trimEnd().split(/\r?\n/)
    checkEntries(entries, kind)
    if (kind === 'source') {
      sourceDigest = digest
      assert.equal(JSON.parse(run('tar', '-xOf', path, 'package.json')).version, version)
      assert.equal(JSON.parse(run('tar', '-xOf', path, 'package-lock.json')).version, version)
    }
    if (kind === 'images') {
      const sourcePath = name + '-cloud-linux-amd64/source/' + archives.source
      const bytes = execFileSync('tar', ['-xOf', path, sourcePath], {
        windowsHide: true,
        maxBuffer: 16 * 1024 ** 2,
      })
      assert.equal(
        createHash('sha256').update(bytes).digest('hex'),
        sourceDigest,
        'Mismatched source kit',
      )
      assert.equal(
        run('tar', '-xOf', path, sourcePath + '.sha256'),
        sourceDigest + '  ' + archives.source + '\n',
      )
    }
    if (kind === 'linux') assert.match(run('tar', '-tvf', path, 'bin/orbit'), /^-rwxr-xr-x/)
    if (kind === 'desktop') {
      const server = unzip
        ? run('unzip', '-p', path, 'default-server.txt')
        : run('tar', '-xOf', path, 'default-server.txt')
      assert.equal(server.trim(), '', 'Public builds cannot preselect a server')
    }
    console.log(file, stat.size, 'bytes', entries.length, 'entries', digest)
  }
}

if (import.meta.main) await verify(resolve(process.argv[3] || 'dist'), process.argv[2])
