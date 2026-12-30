// Read the installed runtime dependency tree without running dependency code.
// The frontend is bundled. The API also ships installed optional native packages.
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { existsSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const read = (file) => readFileSync(file, 'utf8').replaceAll('\r\n', '\n').trim()
const supplemental = (name) => read(join(root, 'licenses', name + '.txt'))
const licenseFiles = (dir) =>
  readdirSync(dir, { withFileTypes: true })
    .filter(
      (file) =>
        file.isFile() &&
        /^(?:licen[cs]e|notice|copying|ofl|third[-_]party[-_]notices)(?:[._-]|$)/i.test(file.name),
    )
    .map((file) => file.name)
    .sort()
    .map((name) => read(join(dir, name)))
    .filter(Boolean)

function terms(pkg, dir) {
  const { name, version, license } = pkg
  const notices = licenseFiles(dir)
  if (name === 'pdfjs-dist') {
    for (const folder of ['cmaps', 'iccs', 'standard_fonts', 'wasm'])
      notices.push(...licenseFiles(join(dir, folder)))
  }
  if (name === '@napi-rs/canvas') notices.push(supplemental('skia'))
  if (!notices.length && license === 'MIT') {
    // These npm tarballs omit the repository LICENSE or include it in README.
    if (/^@earendil-works\/pi-(agent-core|ai|schema|telemetry)$/.test(name) && version === '1.11.0') {
      notices.push(supplemental('earendil-pi'))
      if (name.endsWith('/pi-schema'))
        notices.push(read(join(dir, 'THIRD_PARTY_NOTICES', 'typebox-LICENSE')))
    } else if (name === '@vue/devtools-api' && version === '6.6.4') {
      notices.push(supplemental('vue-devtools-api'))
    } else if (name === 'proxy-agent-negotiate' && version === '1.1.0') {
      notices.push(supplemental('proxy-agent-negotiate'))
    } else if (name === 'abstract-logging' && version === '2.0.1') {
      notices.push(
        read(join(root, 'LICENSE')).replace(/^Copyright .+$/m, 'Copyright © 2026 James Sumners'),
      )
    } else if (['data-uri-to-buffer', 'pg-types', 'pgpass'].includes(name)) {
      const text = read(join(dir, 'README.md')).match(/Copyright \(c\)[\s\S]+?THE SOFTWARE\./i)?.[0]
      if (!text?.includes('Permission is hereby granted')) throw Error('Missing MIT terms for ' + name)
      notices.push(text.replaceAll('&lt;', '<').replaceAll('&gt;', '>'))
    } else if (/^(@napi-rs\/canvas|@node-rs\/argon2)-/.test(name)) {
      const parent = join(dirname(dir), name.split('/')[1].split('-')[0])
      const meta = JSON.parse(read(join(parent, 'package.json')))
      if (meta.version !== version || meta.license !== license) throw Error('Check native pack ' + name)
      notices.push(...licenseFiles(parent))
    }
  }
  if (!notices.length && license === 'Apache-2.0' && name.startsWith('@aws-sdk/'))
    notices.push(read(join(dirname(dir), 'core', 'LICENSE')))
  if (!license || !notices.length) throw Error('Review missing license text for ' + name + '@' + version)
  return [name + '@' + version, license, '', ...new Set(notices)].join('\n')
}

export function dependencyNotices(workspace) {
  if (!['web', 'api'].includes(workspace)) throw Error('Expected web or api')
  const all = new Map()
  function visit(file) {
    const pkg = JSON.parse(read(file))
    const id = pkg.name + '@' + pkg.version
    if (all.has(id)) return
    const internal = ['@orbit/web', '@orbit/api', '@orbit/contracts'].includes(pkg.name)
    all.set(id, internal ? '' : terms(pkg, dirname(file)))
    const resolve = createRequire(file).resolve
    const dependencies = { ...pkg.dependencies }
    if (workspace === 'api') Object.assign(dependencies, pkg.optionalDependencies)
    for (const [name, range] of Object.entries(pkg.peerDependencies ?? {}))
      if (!pkg.peerDependenciesMeta?.[name]?.optional) dependencies[name] = range
    for (const name of Object.keys(dependencies)) {
      const child = resolve
        .paths(name + '/package.json')
        ?.map((dir) => join(dir, name, 'package.json'))
        .find(existsSync)
      if (child) visit(realpathSync(child))
      else if (!pkg.optionalDependencies?.[name]) throw Error('Missing dependency ' + name)
    }
  }
  visit(join(root, 'apps', workspace, 'package.json'))
  const lines = [...all.values()].filter(Boolean).sort()
  return [read(join(root, 'LICENSE')), ...lines].join('\n\n' + '-'.repeat(72) + '\n\n') + '\n'
}

if (import.meta.main) writeFileSync(process.argv[3], dependencyNotices(process.argv[2]))
