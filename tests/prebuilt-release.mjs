import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import { promisify } from 'node:util'

const exec = promisify(execFile)
const docker = async (...args) =>
  (
    await exec('docker', args, {
      windowsHide: true,
      timeout: 240000,
    })
  ).stdout.trim()
async function sha(file) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk)
  return hash.digest('hex')
}

// The regular cloud round trip also exercises the prebuilt kit. Require the
// same source and runtime configuration and keep the engine's other tags intact.
export async function loadKit(folder, dir, version, source, sourceSum) {
  const name = 'Orbit-' + version + '-cloud-linux-amd64'
  const path = resolve(folder, name + '.tar.gz')
  assert.equal(
    (await readFile(path + '.sha256', 'utf8')).trim(),
    (await sha(path)) + '  ' + basename(path),
  )
  const { stdout } = await exec('tar', ['-tzf', path], { windowsHide: true })
  const entries = stdout.trim().split(/\r?\n/)
  const files = entries.map((entry) => {
    assert.ok(entry.startsWith(name + '/') && !entry.includes('..'))
    const file = entry.slice(name.length + 1)
    assert.match(
      file,
      /^(?:(?:README|THIRD_PARTY_NOTICES)(?:\.en)?\.md|LICENSE|licenses\/[\w-]+\.txt|skills\/orbit-collaboration\/SKILL\.md|source\/debian\/[\w.+~-]+\.(?:dsc|xz|gz|bz2|asc)|compose\.yaml|images\.tar|SHA256SUMS|docs\/[\w-]+(?:\.en)?\.md|deploy\/(?:(?:init|maintenance)\.sh|PREBUILT(?:\.en)?\.md)|source\/Orbit-[\d.]+-cloud\.tar\.gz(?:\.sha256)?)$/,
    )
    return file
  })
  assert.equal(new Set(files).size, files.length)
  for (const file of [
    'LICENSE',
    'THIRD_PARTY_NOTICES.md',
    'THIRD_PARTY_NOTICES.en.md',
    'README.md',
    'README.en.md',
    'licenses/Web.txt',
    'licenses/Api.txt',
    'licenses/Node.txt',
    'licenses/app-copyright.txt',
    'licenses/postgres-copyright.txt',
    'licenses/app-packages.txt',
    'licenses/postgres-packages.txt',
  ])
    assert.ok(files.includes(file), 'Missing ' + file)
  assert.ok(files.some((file) => file.startsWith('source/debian/bash_') && file.endsWith('.dsc')))
  await exec('tar', ['-xzf', path, '--strip-components=1', '-C', dir], { windowsHide: true })
  const sums = (await readFile(join(dir, 'SHA256SUMS'), 'utf8')).trim().split(/\r?\n/)
  assert.deepEqual(sums.map((s) => s.slice(66)).sort(), files.filter((s) => s !== 'SHA256SUMS').sort())
  for (const line of sums) assert.equal(line.slice(0, 64), await sha(join(dir, line.slice(66))))
  assert.equal(await sha(join(dir, 'source', basename(source))), sourceSum)

  for (const [path, other] of [
    ['README.md', 'README.en.md'],
    ['README.en.md', 'README.md'],
  ]) {
    const guide = await readFile(join(dir, path), 'utf8')
    assert.ok(guide.includes('](' + other + ')'))
    for (const [, href] of guide.matchAll(/\]\(([^)\s]+)\)/g)) {
      if (/^(?:https?:|#)/.test(href)) continue
      assert.ok(files.includes(href.split('#')[0]), path + ' links to ' + href)
    }
  }
  const images = join(dir, 'images.tar')
  const manifest = JSON.parse((await exec('tar', ['-xOf', images, 'manifest.json'])).stdout)
  const tags = manifest.flatMap((item) => item.RepoTags ?? []).sort()
  assert.equal(tags.length, 2)
  assert.ok(tags[0].startsWith('localhost/orbit-cloud/app:' + version + '-'))
  assert.match(tags[1], /^localhost\/orbit-cloud\/postgres:18\.\d+-[a-f0-9]{16}$/)
  const config = JSON.parse(
    await docker(
      'compose',
      '-p',
      'orbit-kit-check',
      '-f',
      join(dir, 'compose.yaml'),
      '--profile',
      'ops',
      'config',
      '--format',
      'json',
    ),
  )
  for (const [service, rule] of Object.entries(config.services)) {
    assert.equal(rule.image, service === 'app' ? tags[0] : tags[1])
    assert.equal(rule.pull_policy, 'never')
    assert.ok(!rule.build)
  }
  const imageId = (tag) => docker('image', 'ls', '--quiet', '--no-trunc', tag)
  // A tag already installed by the operator must never be overwritten or
  // removed by a test. Import only on a clean engine for these exact tags.
  const present = await Promise.all(tags.map(imageId))
  if (present.every(Boolean)) {
    for (const tag of tags) {
      const { Config: entry } = manifest.find((m) => m.RepoTags?.includes(tag))
      assert.match(entry, /^(?:blobs\/sha256\/[a-f0-9]{64}|[a-f0-9]{64}\.json)$/)
      const { stdout } = await exec('tar', ['-xOf', images, entry], { windowsHide: true })
      const expected = JSON.parse(stdout)
      const [actual] = JSON.parse(await docker('image', 'inspect', tag))
      assert.equal(actual.Os, expected.os)
      assert.equal(actual.Architecture, expected.architecture)
      assert.deepEqual(actual.RootFS.Layers, expected.rootfs.diff_ids)
      for (const key of ['Entrypoint', 'Cmd', 'User', 'Env', 'WorkingDir'])
        assert.ok(
          JSON.stringify(actual.Config[key] ?? null) === JSON.stringify(expected.config[key] ?? null),
          'Loaded image config mismatch for ' + key,
        )
    }
    console.log('Verified installed release images. No local tags will be changed.')
    return async () => {}
  }
  assert.ok(
    present.every((id) => !id),
    'Only part of this kit is loaded. Use an isolated test engine.',
  )
  await docker('image', 'load', '--input', images)
  const loaded = await Promise.all(tags.map(imageId))
  assert.ok(loaded.every((id) => /^sha256:[a-f0-9]{64}$/.test(id)))
  console.log('Verified kit, source checksum, dedicated tags and local image load.')
  return async () => {
    for (const [i, tag] of tags.entries())
      if ((await imageId(tag)) === loaded[i]) await docker('image', 'rm', tag)
  }
}
