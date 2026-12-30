import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { checkEntries } from '../scripts/verify-release.mjs'
import { releaseNames } from '../packages/contracts/releases.ts'

const root = fileURLToPath(new URL('../', import.meta.url))
const read = (path) => readFileSync(join(root, path), 'utf8')
const pkg = JSON.parse(read('package.json'))
const sha = (value) => createHash('sha256').update(value).digest('hex')

test('release metadata and documentation agree with the root version', () => {
  const lock = JSON.parse(read('package-lock.json'))
  assert.match(pkg.version, /^\d+\.\d+\.\d+$/)
  assert.equal(lock.version, pkg.version)
  assert.equal(lock.packages[''].version, pkg.version)
  assert.equal(pkg.license, 'MIT')
  assert.equal(lock.packages[''].license, pkg.license)
  assert.match(read('LICENSE'), /^MIT License\n\nCopyright \(c\) \d{4} C1ves/)
  for (const file of ['CHANGELOG.md', 'CHANGELOG.en.md'])
    assert.ok(
      read(file)
        .split('\n')
        .includes('## ' + pkg.version),
    )
  for (const file of ['README.md', 'README.en.md']) {
    const body = read(file)
    for (const name of Object.values(releaseNames(pkg.version)))
      assert.ok(body.includes(name), file + ': ' + name)
    for (const kind of ['cloud', 'cloud-linux-amd64'])
      assert.ok(body.includes('Orbit-' + pkg.version + '-' + kind + '.tar.gz'), file)
  }
  for (const file of ['clients/cli/build.ps1', 'clients/windows/build.ps1']) {
    assert.match(read(file), /package\.json/)
    assert.doesNotMatch(read(file), /\$Version\s*=\s*['"]\d/i)
  }
  assert.match(read('clients/Directory.Build.props'), /package\.json/)
  for (const name of ['Desktop', 'Cli'])
    assert.doesNotMatch(read('clients/windows/' + name + '/Orbit.' + name + '.csproj'), /<Version>\d/)
})

test('the original migration ledger is byte-stable and new migrations are appended', () => {
  const files = readdirSync(join(root, 'apps/api/sql'))
    .filter((file) => file.endsWith('.sql'))
    .sort()
  files.forEach((file, i) => assert.ok(file.startsWith(String(i + 1).padStart(3, '0') + '_'), file))
  const baseline = files
    .slice(0, 29)
    .map((file) => file + '|' + sha(read('apps/api/sql/' + file)) + '\n')
  assert.equal(
    sha(baseline.join('')),
    'e25e6e60ba155fd63bd73a0b9b6f900a11e806989b1f7ed8576fa97e9d97f267',
  )
})

test('the portable release verifier refuses missing, duplicate, private and unexpected entries', () => {
  const entries = [
    'bin/orbit.exe',
    'docs/CLI.md',
    'docs/CLI.en.md',
    'docs/AGENT.md',
    'docs/AGENT.en.md',
    'LICENSE',
    'THIRD_PARTY_NOTICES.md',
    'THIRD_PARTY_NOTICES.en.md',
    'licenses/DotNet-LICENSE.txt',
    'licenses/DotNet-THIRD-PARTY-NOTICES.txt',
    'licenses/ProtectedData.txt',
  ]
  checkEntries(entries, 'windows')
  for (const file of entries)
    assert.throws(
      () =>
        checkEntries(
          entries.filter((entry) => entry !== file),
          'windows',
        ),
      /Missing/,
    )
  for (const extra of [
    'LICENSE',
    'license',
    '../notes',
    'cli\\orbit.exe',
    '.env',
    '.local/profile',
    'setup.exe',
    'old.msi',
    'data.db',
    'unexpected.txt',
  ])
    assert.throws(() => checkEntries([...entries, extra], 'windows'), extra)
})

// Keep the published guides paired. A new client can document its prototype
// in a single language without changing the release set or installing an SDK.
const guides = [
  'README',
  'CONTRIBUTING',
  'CHANGELOG',
  'THIRD_PARTY_NOTICES',
  'DESIGN',
  'PRODUCT',
  'deploy/PREBUILT',
  'docs/AGENT',
  'docs/AGENT-QUICKSTART',
  'docs/CLI',
  'docs/DEPLOYMENT',
  'docs/FAQ',
  'docs/PERMISSIONS',
  'docs/PI',
  'docs/RELEASING',
  'docs/WINDOWS',
]

test('each public guide links to its Chinese and English counterpart', () => {
  for (const guide of guides) {
    const name = guide.split('/').at(-1)
    const chinese = read(guide + '.md')
    const english = read(guide + '.en.md')
    assert.ok(chinese.includes('[English](' + name + '.en.md)'), guide)
    assert.ok(english.includes('[中文](' + name + '.md)'), guide)
    assert.notEqual(chinese, english, guide)
  }
})

test('local documentation links resolve inside the repository', () => {
  const files = new Set(guides.flatMap((guide) => [guide + '.md', guide + '.en.md']))
  for (const file of readdirSync(join(root, 'docs'))) if (file.endsWith('.md')) files.add('docs/' + file)
  for (const file of files) {
    const md = read(file).replace(/^\x60{3}.*?^\x60{3}/gms, '')
    for (const match of md.matchAll(/\]\(([^)\s]+)\)|<img[^>]*\bsrc="([^"]+)"/g)) {
      const href = match[1] || match[2]
      if (/^(?:https?:|mailto:)/.test(href)) continue
      const [relative, fragment] = href.split('#')
      const path = relative
        ? resolve(root, dirname(file), decodeURIComponent(relative))
        : resolve(root, file)
      const message = file + ' links to ' + href
      assert.ok(path.startsWith(resolve(root) + sep) && existsSync(path), message)
      if (fragment && path.endsWith('.md')) {
        const headings = readFileSync(path, 'utf8').matchAll(/^#{1,6} (.+)$/gm)
        const anchors = [...headings].map(([, title]) =>
          title
            .toLowerCase()
            .replace(/[^\p{L}\p{N} _-]/gu, '')
            .replaceAll(' ', '-'),
        )
        assert.ok(anchors.includes(decodeURIComponent(fragment)), message)
      }
    }
  }
})

test('the tracked tree excludes workstation state and obsolete installers', () => {
  if (!existsSync(join(root, '.git'))) return
  const files = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' })
    .split('\0')
    .filter(Boolean)
  for (const path of files) {
    if (['.env.example', '.env.development.example'].includes(path)) continue
    assert.doesNotMatch(
      path,
      /(^|\/)(?:\.env(?:\.[^/]*)?|\.local|node_modules|dist|test-results|playwright-report|pgdata|SetupTests?|Orbit\.wxs|InstallerTools\.csproj)(?:\/|$)|\.(?:msi|exe|dll|pdb|key|pfx|pem|sqlite|db|dump|log|bak|zip|tar\.gz)$/i,
    )
  }
})
