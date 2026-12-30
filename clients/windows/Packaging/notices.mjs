// Collect third-party notices from the actual runtime packs and installed web
// dependencies. No network access or user configuration is needed for this step.
import { dependencyNotices } from '../../../deploy/notices.mjs'
import { join } from 'node:path'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'

const [, , assetsFile, destination, cliAssetsFile] = process.argv
const assets = JSON.parse(readFileSync(assetsFile, 'utf8'))
const notices = (dir) =>
  readdirSync(dir, { withFileTypes: true })
    .filter(
      (file) =>
        file.isFile() && /^(licen[cs]e|notice|copying|ofl|third-party-notices)\b/i.test(file.name),
    )
    .map((file) => readFileSync(join(dir, file.name), 'utf8').trim())
    .join('\n\n')

mkdirSync(destination, { recursive: true })
const runtime = Object.values(assets.project.frameworks)[0].downloadDependencies
for (const { name, version } of runtime) {
  if (!/^Microsoft\.(NETCore|WindowsDesktop)\.App\.Runtime\./.test(name)) continue
  const pack = Object.keys(assets.packageFolders)
    .map((dir) => join(dir, name.toLowerCase(), version.slice(1).split(',')[0]))
    .find(existsSync)
  const text = pack && notices(pack)
  if (!text) throw Error('No runtime notices for ' + name)
  writeFileSync(join(destination, name + '.txt'), text)
}

// The CLI's Windows credentials package ships the same MIT and third-party
// notices as .NET. Keep its own attribution alongside the runtime license.
if (cliAssetsFile) {
  const cli = JSON.parse(readFileSync(cliAssetsFile, 'utf8'))
  const dependency = Object.entries(cli.libraries).find(([name]) =>
    name.startsWith('System.Security.Cryptography.ProtectedData/'),
  )
  if (dependency) {
    const [id, info] = dependency
    const dir = Object.keys(cli.packageFolders)
      .map((root) => join(root, info.path))
      .find(existsSync)
    if (!dir) throw Error('Missing CLI package ' + id)
    const metadata = readFileSync(join(dir, 'system.security.cryptography.protecteddata.nuspec'), 'utf8')
    const copyright = metadata.match(/<copyright>([^<]+)<\/copyright>/)?.[1]
    const extra = notices(dir)
    if (!copyright || !metadata.includes('<license type="expression">MIT</license>') || !extra)
      throw Error('Check the current license and notices for ' + id)
    const path = join(destination, 'Microsoft.NETCore.App.Runtime.win-x64.txt')
    const text = readFileSync(path, 'utf8')
    writeFileSync(path, [id, copyright, text, ...(text.includes(extra) ? [] : [extra])].join('\n\n'))
  }
}

writeFileSync(join(destination, 'Web.txt'), dependencyNotices('web'))
