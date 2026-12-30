// Build once on a networked machine. The destination only needs Linux
// containers, Compose and the two images shipped in the archive.
import { spawnSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { createReadStream, existsSync } from 'node:fs'
import { copyFile, mkdir, mkdtemp, readFile, realpath, rm, writeFile, constants } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { imageSources } from './image-sources.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const { version } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
assert.match(version, /^\d+\.\d+\.\d+$/)
const dist = join(root, 'dist')
const output = process.argv[2] ? resolve(process.argv[2]) : dist
const name = 'Orbit-' + version + '-cloud-linux-amd64'
const source = join(dist, 'Orbit-' + version + '-cloud.tar.gz')
const target = join(output, name + '.tar.gz')
const platform = 'linux/amd64'
const pgRelease = '18.7'
const pg = 'postgres:' + pgRelease + '-trixie'
if (existsSync(target) || existsSync(target + '.sha256'))
  throw Error('目标发行包已存在，请指定另一个输出目录。')

function run(bin, args, cwd = root) {
  const result = spawnSync(bin, args, {
    cwd,
    encoding: 'utf8',
    windowsHide: true,
    maxBuffer: 8 * 1024 ** 2,
  })
  if (result.error) throw result.error
  if (result.status !== 0) throw Error(bin + ' failed\n' + result.stderr.slice(-1500))
  return result.stdout.trim()
}
const docker = (...args) => run('docker', args)
async function digest(file) {
  const hash = createHash('sha256')
  for await (const block of createReadStream(file)) hash.update(block)
  return hash.digest('hex')
}

if (!existsSync(source) || !existsSync(source + '.sha256'))
  throw Error('请先运行 npm run build:cloud 生成源码包和校验文件。')
const sum = await digest(source)
assert.equal((await readFile(source + '.sha256', 'utf8')).trim(), sum + '  ' + basename(source))
const paths = run('tar', ['-tzf', source]).split(/\r?\n/)
for (const path of paths) {
  assert.match(path, /^[\w.-][\w./-]*$/)
  assert.ok(!path.includes('..') && !path.startsWith('.local/') && path !== '.env')
}
assert.ok(
  run('tar', ['-tvzf', source])
    .split(/\r?\n/)
    .every((s) => /^[-d]/.test(s)),
)
assert.equal(docker('version', '--format', '{{.Server.Os}}/{{.Server.Arch}}'), platform)
const [major, minor] = docker('version', '--format', '{{.Server.APIVersion}}').split('.').map(Number)
assert.ok(major > 1 || (major === 1 && minor >= 48), '导出单一平台的镜像需要 Docker API 1.48 或更新版本')
if (!docker('image', 'ls', '--quiet', pg))
  docker('image', 'pull', '--platform', platform, 'docker.io/library/' + pg)

await mkdir(output, { recursive: true })
const parent = await realpath(output)
const work = await mkdtemp(join(parent, '.orbit-prebuilt-'))
const src = join(work, 'source')
const kit = join(work, name)
const temporary = new Map()
function inspect(ref) {
  const [arch, id] = docker(
    'image',
    'inspect',
    '--format',
    '{{.Os}}/{{.Architecture}} {{.Id}}',
    ref,
  ).split(' ')
  assert.equal(arch, platform)
  assert.match(id, /^sha256:[0-9a-f]{64}$/)
  return id
}
function alias(ref, component) {
  const id = inspect(ref)
  const tag = 'localhost/orbit-cloud/' + component + '-' + id.slice(7, 23)
  const previous = docker('image', 'ls', '--no-trunc', '--quiet', tag)
  // A multi-platform tag can be an OCI index before export and a single
  // manifest after load. Compare the selected manifest before reusing it.
  if (previous && previous !== id) {
    const selected = (image) =>
      docker('image', 'inspect', '--platform', platform, '--format', '{{.Id}}', image)
    if (major === 1 && minor < 49)
      throw Error('本机已有不同标识的同名镜像，核对单平台标识需要 Docker API 1.49 或更新版本。')
    assert.equal(selected(tag), selected(ref), 'Refusing to replace another local image')
  } else if (!previous) {
    docker('image', 'tag', ref, tag)
    temporary.set(tag, id)
  }
  return tag
}

try {
  await mkdir(src)
  await mkdir(kit)
  run('tar', ['-xzf', source, '-C', src])
  assert.equal(JSON.parse(await readFile(join(src, 'package.json'), 'utf8')).version, version)
  const buildTag = 'localhost/orbit-cloud/build:' + randomUUID()
  console.log('Building from the verified source release ' + sum.slice(0, 12))
  docker(
    'build',
    '--platform',
    platform,
    '--provenance=false',
    '--tag',
    buildTag,
    '--file',
    join(src, 'deploy', 'Dockerfile'),
    src,
  )
  temporary.set(buildTag, inspect(buildTag))
  const app = alias(buildTag, 'app:' + version)
  const database = alias(pg, 'postgres:' + pgRelease)
  const pgVersion = docker(
    'run',
    '--rm',
    '--network',
    'none',
    '--read-only',
    '--pull',
    'never',
    '--entrypoint',
    'postgres',
    database,
    '--version',
  )
  assert.equal(pgVersion.split(/\s+/)[2], pgRelease)
  console.log(pgVersion)

  // Keep the source deployment's ports, environment expressions, volumes,
  // read-only mounts and maintenance jobs. Never resolve the packager's .env.
  const original = (await readFile(join(src, 'compose.yaml'), 'utf8')).replaceAll('\r\n', '\n')
  const image = (tag) => '    image: ' + tag + '\n    pull_policy: never\n'
  const build =
    '    build:\n      context: .\n      dockerfile: deploy/Dockerfile\n      args:\n        NODE_IMAGE: ${NODE_IMAGE:-node:24-bookworm-slim}\n'
  const postgres = '    image: ${POSTGRES_IMAGE:-postgres:18}\n'
  assert.equal(original.split(build).length, 2)
  assert.equal(original.split(postgres).length, 5)
  const compose = original.replace(build, image(app)).replaceAll(postgres, image(database))
  await writeFile(join(kit, 'compose.yaml'), compose)
  const config = JSON.parse(
    run(
      'docker',
      ['compose', '-p', 'orbit-prebuilt-check', '--profile', 'ops', 'config', '--format', 'json'],
      kit,
    ),
  )
  assert.deepEqual(Object.keys(config.services).sort(), ['app', 'backup', 'db', 'init', 'restore'])
  for (const [service, rule] of Object.entries(config.services)) {
    assert.equal(rule.image, service === 'app' ? app : database)
    assert.equal(rule.pull_policy, 'never')
    assert.ok(!rule.build)
  }

  const files = ['compose.yaml', 'images.tar']
  // Keep the two language switches valid when moving the guides to the kit root.
  for (const suffix of ['.md', '.en.md']) {
    const readme = 'README' + suffix
    const guide = await readFile(join(src, 'deploy', 'PREBUILT' + suffix), 'utf8')
    await writeFile(
      join(kit, readme),
      guide
        .replaceAll('\r\n', '\n')
        .replaceAll('](../', '](')
        .replaceAll('](PREBUILT.', '](README.')
        .replace(/Orbit-\d+\.\d+\.\d+-cloud-linux-amd64/g, name),
    )
    files.push(readme)
  }
  for (const path of [
    'LICENSE',
    'deploy/PREBUILT.md',
    'deploy/PREBUILT.en.md',
    'THIRD_PARTY_NOTICES.md',
    'THIRD_PARTY_NOTICES.en.md',
    'skills/orbit-collaboration/SKILL.md',
    ...paths.filter((p) => /^licenses\/[\w-]+\.txt$/.test(p)),
    'deploy/init.sh',
    'deploy/maintenance.sh',
    ...paths.filter((p) => /^docs\/[\w-]+(?:\.en)?\.md$/.test(p)),
  ]) {
    await mkdir(dirname(join(kit, path)), { recursive: true })
    await copyFile(join(src, path), join(kit, path))
    files.push(path)
  }
  // Preserve the licenses of what was actually built, including OS components.
  const inspectFile = (image, ...args) =>
    docker(
      'run',
      '--pull',
      'never',
      '--rm',
      '--network',
      'none',
      '--read-only',
      '--cap-drop',
      'ALL',
      '--security-opt',
      'no-new-privileges',
      '--entrypoint',
      args[0],
      image,
      ...args.slice(1),
    )
  async function notice(name, text) {
    assert.ok(text.length, name)
    const path = 'licenses/' + name + '.txt'
    assert.ok(!files.includes(path))
    await writeFile(join(kit, path), text + '\n')
    files.push(path)
  }
  await notice('Web', inspectFile(app, 'cat', '/srv/orbit/apps/web/dist/THIRD-PARTY-NOTICES.txt'))
  await notice('Api', inspectFile(app, 'cat', '/srv/orbit/licenses/Api.txt'))
  await notice(
    'Node',
    inspectFile(
      app,
      'sh',
      '-ec',
      'node --version; cat /usr/local/LICENSE /usr/local/lib/node_modules/npm/LICENSE /opt/yarn-*/LICENSE',
    ),
  )
  const inventories = []
  for (const [kind, image] of [
    ['app', app],
    ['postgres', database],
  ]) {
    const inventory = inspectFile(
      image,
      'dpkg-query',
      '-W',
      '-f=${binary:Package}\\t${Version}\\t${source:Package}\\t${source:Version}\\n',
    )
    inventories.push(inventory)
    await notice(kind + '-packages', 'Binary\tVersion\tSource\tSource version\n' + inventory)
    await notice(
      kind + '-copyright',
      inspectFile(
        image,
        'sh',
        '-ec',
        'for f in /usr/share/common-licenses/* /usr/share/doc/*/copyright; do printf "\\n%s\\n\\n" "$f"; cat "$f"; done',
      ),
    )
  }
  await mkdir(join(kit, 'source'))
  files.push(...(await imageSources(inventories, kit)))
  for (const path of [source, source + '.sha256']) {
    const dest = 'source/' + basename(path)
    await copyFile(path, join(kit, dest))
    files.push(dest)
  }
  assert.equal(await digest(join(kit, 'source', basename(source))), sum)
  const images = join(kit, 'images.tar')
  docker('image', 'save', '--platform', platform, '--output', images, app, database)
  const manifest = JSON.parse(run('tar', ['-xOf', images, 'manifest.json']))
  assert.deepEqual(manifest.flatMap((i) => i.RepoTags ?? []).sort(), [app, database].sort())
  const lines = []
  for (const path of files.sort()) lines.push((await digest(join(kit, path))) + '  ' + path)
  await writeFile(join(kit, 'SHA256SUMS'), lines.join('\n') + '\n')
  files.push('SHA256SUMS')

  // Use the same GNU tar on all build hosts. Only this private workspace
  // is mounted. Every archived file is a regular file with a fixed owner.
  const archive = join(work, basename(target))
  await writeFile(join(work, 'files.txt'), files.map((s) => name + '/' + s + '\n').join(''))
  const uid = process.getuid?.() ?? 0
  const gid = process.getgid?.() ?? 0
  docker(
    'run',
    '--rm',
    '--pull',
    'never',
    '--network',
    'none',
    '--read-only',
    '--user',
    uid + ':' + gid,
    '--cap-drop',
    'ALL',
    '--security-opt',
    'no-new-privileges',
    '--mount',
    'type=bind,source=' + work + ',target=/work',
    '--workdir',
    '/work',
    '--entrypoint',
    'tar',
    database,
    '--format=ustar',
    '--numeric-owner',
    '--owner=0',
    '--group=0',
    '--mode=0644',
    '-czf',
    basename(target),
    '--verbatim-files-from',
    '--files-from=files.txt',
  )
  assert.deepEqual(
    run('tar', ['-tzf', archive]).split(/\r?\n/).sort(),
    files.map((s) => name + '/' + s).sort(),
  )
  const line = (await digest(archive)) + '  ' + basename(target) + '\n'
  await copyFile(archive, target, constants.COPYFILE_EXCL)
  await writeFile(target + '.sha256', line, { flag: 'wx' })
  console.log(line.trim())
} finally {
  for (const [tag, id] of [...temporary].reverse()) {
    try {
      if (inspect(tag) === id) docker('image', 'rm', tag)
    } catch {
      console.warn('保留正在使用或已变更的本地镜像 ' + tag)
    }
  }
  if (
    dirname(work) === parent &&
    basename(work).startsWith('.orbit-prebuilt-') &&
    (await realpath(work)) === work
  )
    await rm(work, { recursive: true, force: true, maxRetries: 8, retryDelay: 300 })
}
