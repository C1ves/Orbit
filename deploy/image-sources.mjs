// Keep matching Debian source packages with the redistributed binary images.
// Download only on the release builder. Never extract or run upstream sources.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile, copyFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const cache = join(root, '.local', 'image-sources')
const snapshot = 'https://snapshot.debian.org'
const pgArchive = 'https://apt-archive.postgresql.org/pub/repos/apt/pool/main/p/'
const hash = (bytes, algo) => createHash(algo).update(bytes).digest('hex')

async function fetchFile(urls, check) {
  for (let i = 0; ; i++) {
    const url = urls[i % urls.length]
    try {
      const result = await fetch(url, { signal: AbortSignal.timeout(180000) })
      if (!result.ok) throw Error(result.status + ' ' + url)
      const data = Buffer.from(await result.arrayBuffer())
      check(data)
      return data
    } catch (error) {
      if (i >= 4) throw error
      await delay(1000 * (i + 1))
    }
  }
}

async function descriptor(name, version) {
  const dsc = name + '_' + version.replace(/^\d+:/, '') + '.dsc'
  const check = (bytes) => {
    assert.equal(bytes.toString().match(/^Source: (\S+)$/m)?.[1], name)
    assert.equal(bytes.toString().match(/^Version: (\S+)$/m)?.[1], version)
  }
  if (version.includes('pgdg')) {
    const base = pgArchive + name + '/'
    const urls = (file) => [base + file, base.replace('apt-archive.', 'apt.') + file]
    return { dsc, bytes: await fetchFile(urls(dsc), check), urls }
  }

  const url =
    snapshot + '/mr/package/' + name + '/' + encodeURIComponent(version) + '/srcfiles?fileinfo=1'
  const info = JSON.parse(
    await fetchFile([url], (bytes) => {
      const result = JSON.parse(bytes)
      assert.equal(result.package, name)
      assert.equal(result.version, version)
      assert.ok(result.fileinfo)
    }),
  )
  const byFile = new Map()
  for (const [id, entries] of Object.entries(info.fileinfo)) {
    assert.match(id, /^[a-f0-9]{40}$/)
    for (const entry of entries) byFile.set(entry.name, id)
  }
  const urls = (file) => {
    const id = byFile.get(file)
    assert.ok(id, 'Missing source on Debian Snapshot: ' + file)
    const prefix = name.startsWith('lib') ? name.slice(0, 4) : name[0]
    return [
      snapshot + '/file/' + id,
      'https://deb.debian.org/debian/pool/main/' + prefix + '/' + name + '/' + file,
    ]
  }
  const bytes = await fetchFile(urls(dsc), (data) => {
    check(data)
    // Snapshot addresses files by SHA-1. The descriptor provides SHA-256
    // digests for all of its referenced archives.
    assert.equal(hash(data, 'sha1'), byFile.get(dsc))
  })
  return { dsc, bytes, urls }
}

export async function imageSources(inventories, kit) {
  const sources = new Map()
  for (const inventory of inventories) {
    for (const row of inventory.trim().split(/\r?\n/)) {
      const [, , name, version] = row.split('\t')
      assert.match(name, /^[a-z0-9][a-z0-9.+-]+$/)
      assert.match(version, /^[\w.+:~-]+$/)
      // All packages from both Debian bases, except these permissive projects.
      if (['llvm-toolchain-19', 'openssl', 'icu'].includes(name)) continue
      sources.set(name + ' ' + version, [name, version])
    }
  }
  const dir = 'source/debian/'
  await mkdir(join(kit, dir), { recursive: true })
  await mkdir(cache, { recursive: true })
  const files = new Map()
  const queue = sources.values()
  const failures = []
  async function worker() {
    for (const [name, version] of queue) {
      try {
        const { dsc, bytes, urls } = await descriptor(name, version)
        const checks = bytes.toString().match(/^Checksums-Sha256:\n((?: [^\n]+\n?)+)/m)?.[1]
        assert.ok(checks, 'Missing source checksums for ' + dsc)
        await writeFile(join(kit, dir, dsc), bytes)
        files.set(dsc, hash(bytes, 'sha256'))
        for (const line of checks.trim().split('\n')) {
          const [digest, size, file] = line.trim().split(/\s+/)
          assert.match(digest, /^[a-f0-9]{64}$/)
          assert.match(file, /^[\w][\w.+~-]*\.(?:xz|gz|bz2|asc)$/)
          if (files.has(file)) {
            assert.equal(files.get(file), digest)
            continue
          }
          files.set(file, digest)
          const path = join(cache, digest)
          const verify = (data) => {
            assert.equal(data.length, Number(size))
            assert.equal(hash(data, 'sha256'), digest)
          }
          try {
            verify(await readFile(path))
          } catch {
            await writeFile(path, await fetchFile(urls(file), verify))
          }
          await copyFile(path, join(kit, dir, file))
        }
      } catch (error) {
        failures.push(name + ' ' + version + ': ' + error.message)
      }
    }
  }
  await Promise.all([worker(), worker(), worker()])
  if (failures.length) throw Error('Incomplete image sources\n' + failures.join('\n'))
  console.log('Verified ' + sources.size + ' source packages for the base images')
  return [...files.keys()].sort().map((file) => dir + file)
}
