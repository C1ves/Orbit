import { openLogin } from './open-login.mjs'
import assert from 'node:assert/strict'
import { copyFile, mkdtemp, rm, writeFile, readFile } from 'node:fs/promises'
import { createReadStream } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createHash, randomUUID } from 'node:crypto'
import { chromium } from 'playwright'
import { releaseNames } from '@orbit/contracts'
import { fixture } from './fixture.mjs'
import { login } from './pi-session.mjs'
import { signIn, button } from './windows-session.mjs'
import { digest } from '../apps/api/src/db.ts'

const dir = await mkdtemp(join(tmpdir(), 'orbit-public-download-'))
const { version } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
const names = releaseNames(version)
// Release verification uses all three local archives. Routine CI only needs fixtures.
const release = process.argv.includes('--release')
const portable = process.env.ORBIT_WINDOWS_PACKAGE?.replace(/\.zip$/i, '')
async function sha256(path) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return hash.digest('hex')
}
process.env.ORBIT_RELEASES = dir
process.env.PI_FORCE_OFF = '1'
let browser, f
const labels = { desktop: 'Windows 客户端', windows: 'Windows CLI', linux: 'Linux CLI' }
try {
  for (const name of Object.values(names)) {
    if (release) {
      for (const file of [name, name + '.sha256'])
        await copyFile(new URL('../dist/' + file, import.meta.url), join(dir, file))
      continue
    }
    if (portable && name === names.desktop) {
      await copyFile(portable + '.zip', join(dir, name))
      await copyFile(portable + '.zip.sha256', join(dir, name + '.sha256'))
      continue
    }
    const content = 'Orbit browser fixture ' + name
    await writeFile(join(dir, name), content)
    await writeFile(join(dir, name + '.sha256'), digest(content) + '  ' + name + '\n')
  }
  f = await fixture()
  browser = await chromium.launch({ channel: process.env.ORBIT_BROWSER || 'chrome' })
  const p = await browser.newPage({
    locale: 'zh-CN',
    viewport: { width: 1280, height: 800 },
    permissions: ['clipboard-read', 'clipboard-write'],
  })
  p.setDefaultTimeout(6500)
  const errors = []
  p.on('pageerror', (e) => errors.push(e.name))
  const link = (label) => p.getByRole('link', { name: label, exact: true })
  await p.addInitScript(() => {
    // Exercise the browser command without replacing the operator's clipboard.
    let copied = ''
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (text) => {
          copied = text
        },
        readText: async () => copied,
      },
    })
  })
  await openLogin(p, f.address + '/login')
  await link('下载客户端与 CLI').click()
  await p.waitForURL(f.address + '/download')
  await p.locator('.packages').waitFor()
  assert.equal(names.desktop, 'Orbit-' + version + '-win-x64.zip')
  const desktop = p.locator('.desktop-release')
  const guide = desktop.locator('.guide-toggle')
  const instructions = desktop.locator('#portable-guide')
  assert.equal(await guide.getAttribute('aria-controls'), 'portable-guide')
  assert.equal(await guide.getAttribute('aria-expanded'), 'false')
  assert.equal(await instructions.isVisible(), false)
  await guide.press('Enter')
  await instructions.waitFor()
  assert.equal(await guide.getAttribute('aria-expanded'), 'true')
  const copy = await desktop.innerText()
  for (const text of [
    '免安装',
    '完整解压',
    'Orbit.Desktop.exe',
    '.\\cli\\orbit.exe',
    'WebView2',
    '升级',
    '新文件夹',
  ])
    assert.ok(copy.includes(text), text)
  assert.doesNotMatch(copy, /安装程序|安装包|安装向导|\.msi|setup\.exe/i)
  assert.equal(
    await link('从微软获取 WebView2').getAttribute('href'),
    'https://developer.microsoft.com/microsoft-edge/webview2/',
  )
  assert.equal(await p.locator('[download]').count(), 6)
  assert.equal(await p.locator('a[href*="-setup.exe"],a[href*=".msi"]').count(), 0)
  const commands = { desktop: '.\\cli\\orbit.exe', windows: '.\\bin\\orbit.exe', linux: './bin/orbit' }
  for (const [kind, label] of Object.entries(labels)) {
    let archiveHash
    for (const checksum of [false, true]) {
      const filename = names[kind] + (checksum ? '.sha256' : '')
      const download = p.waitForEvent('download')
      await link('下载 ' + label + (checksum ? ' SHA-256 校验文件' : '')).click()
      const result = await download
      assert.equal(result.suggestedFilename(), filename)
      const path = await result.path()
      if (checksum) {
        assert.equal(await readFile(path, 'utf8'), archiveHash + '  ' + names[kind] + '\n')
      } else {
        archiveHash = await sha256(path)
        assert.equal(archiveHash, await sha256(join(dir, filename)))
      }
      await result.delete()
      assert.equal(
        await p.locator('.login-command code').textContent(),
        commands[kind] + ' login --server ' + f.address,
      )
    }
  }
  for (const [label, cmd] of [
    ['Linux CLI', commands.linux],
    ['Windows CLI', commands.windows],
    ['桌面版', commands.desktop],
    ['已加入 PATH', 'orbit'],
  ]) {
    await button(p, label).click()
    await button(p, '复制登录命令').click()
    await button(p, '登录命令已复制').waitFor()
    assert.equal(
      await p.evaluate(() => navigator.clipboard.readText()),
      cmd + ' login --server ' + f.address,
    )
  }
  await button(p, '桌面版').focus()
  await p.keyboard.press('Enter')
  assert.equal(await button(p, '桌面版').getAttribute('aria-pressed'), 'true')
  assert.match(await p.locator('.instruction').innerText(), /桌面版.*PowerShell/)
  let layouts = 0
  const screenWidths = process.argv.includes('--smoke')
    ? [1280, 320]
    : [
        1440, 1217, 1216, 1140, 1089, 1088, 1061, 1060, 1016, 945, 944, 866, 820, 800, 786, 768, 760,
        759, 740, 690, 689, 688, 620, 561, 560, 545, 544, 540, 414, 401, 400, 390, 358, 356, 355, 320,
      ]
  async function widths(selectors, checkEntry = false) {
    for (const width of screenWidths) {
      await p.setViewportSize({ width, height: 768 })
      for (const [scale, theme] of [
        [16, 'light'],
        [20, 'dark'],
      ]) {
        const wide = await p.evaluate(
          async ({ selectors, scale, theme }) => {
            const root = document.documentElement
            root.style.fontSize = scale + 'px'
            root.dataset.theme = theme
            await document.fonts.ready
            await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
            const issues = Array.from(document.querySelectorAll(selectors))
              .filter((el) => el.clientWidth && el.scrollWidth > el.clientWidth + 2)
              .map((el) => [el.className, el.clientWidth, el.scrollWidth])
            const art = document.querySelector('.desktop-body .orbit-art')?.getBoundingClientRect()
            if (art) {
              for (const el of document.querySelectorAll('.intro h1,.version,.feature')) {
                const text = document.createRange()
                text.selectNodeContents(el)
                for (const rect of text.getClientRects()) {
                  if (rect.right > art.left && rect.top < art.bottom && rect.bottom > art.top)
                    issues.push(['art overlaps text', el.className || el.tagName])
                }
              }
            }
            const rows = new Map()
            for (const button of document.querySelectorAll('.methods button')) {
              rows.set(button.offsetTop, (rows.get(button.offsetTop) ?? 0) + 1)
            }
            if (rows.size > 1 && [...rows.values()].some((count) => count !== 2))
              issues.push(['unbalanced login buttons', ...rows.values()])
            for (const link of document.querySelectorAll('a.checksum')) {
              const text = document.createRange()
              text.selectNodeContents(link)
              if (text.getClientRects().length > 1) issues.push(['wrapped checksum'])
            }
            return issues
          },
          { selectors, scale, theme },
        )
        assert.deepEqual(wide, [], 'layout at ' + width + ' / ' + scale + ': ' + JSON.stringify(wide))
        if (checkEntry) {
          const entry = link('下载客户端与 CLI')
          assert.equal(await entry.count(), 1, 'one visible download entry at ' + width + ' / ' + scale)
          assert.equal(await entry.getAttribute('href'), '/download')
          await entry.click({ trial: true, timeout: 2500 })
        }
        layouts++
      }
    }
  }
  const downloadSelectors =
    'html,.download-page,header,.cli-build,.get-file,.methods,.desktop-release,.desktop-body,.portable-guide,.portable-guide p,.packages,.login-command,.file-info,.instruction,.cli-release,.cli-login,.terminal,.primary-action,.feature'
  await widths(downloadSelectors)
  async function switchLanguage(value) {
    await p.locator('.display-options > button').click()
    await p.locator('.display-pop select').selectOption(value)
    await p.keyboard.press('Escape')
    await p.locator('html[lang="' + value + '"]').waitFor()
  }
  await switchLanguage('en')
  assert.equal(await p.title(), 'Download Orbit')
  assert.doesNotMatch(await instructions.innerText(), /[\p{Script=Han}。]/u)
  for (const label of ['Windows CLI', 'Linux CLI']) {
    await link('Download ' + label).waitFor()
    await link('Download ' + label + ' SHA-256 checksum').waitFor()
  }
  assert.equal(await button(p, 'Desktop').getAttribute('aria-pressed'), 'true')
  assert.match(await p.locator('.instruction').innerText(), /PowerShell/)
  await widths(downloadSelectors)
  await switchLanguage('zh-CN')
  await guide.click()
  await instructions.waitFor({ state: 'hidden' })
  assert.equal(await guide.getAttribute('aria-expanded'), 'false')
  await link('进入网页版').click()
  const credentials = { name: 'download_tester', password: randomUUID() }
  const a = await login(f, credentials, 'register')
  await a('/projects', { name: '小组' })
  await f.db.query('UPDATE users SET admin=true,nickname=$1 WHERE name=$2', [
    '长昵称用户名字'.repeat(4),
    credentials.name,
  ])
  await signIn(p, credentials)
  await widths(
    'html,.home-bar,.home-band,.home-navigation,.personal-tools,main,.home-top,.home-actions',
    true,
  )
  await link('下载客户端与 CLI').click()
  await p.locator('.packages').waitFor()
  const manifest = await (await p.request.get(f.address + '/downloads/manifest.json')).json()
  await p.route('**/downloads/manifest.json', (route) =>
    route.fulfill({ json: { version, packages: { desktop: manifest.packages.desktop } } }),
  )
  await p.reload()
  await link('下载 Windows 客户端').waitFor()
  assert.equal(await p.locator('[download]').count(), 2)
  assert.equal(await button(p, '桌面版').getAttribute('aria-pressed'), 'true')
  assert.equal(
    await p.locator('.login-command code').textContent(),
    commands.desktop + ' login --server ' + f.address,
  )
  await p.route('**/downloads/manifest.json', (route) =>
    route.fulfill({ json: { version, packages: { linux: manifest.packages.linux } } }),
  )
  await p.reload()
  await link('下载 Linux CLI').waitFor()
  assert.equal(await p.locator('[download]').count(), 2)
  assert.equal(await guide.count(), 0)
  assert.equal(await button(p, 'Linux CLI').getAttribute('aria-pressed'), 'true')
  await p.route('**/downloads/manifest.json', (route) =>
    route.fulfill({ json: { version, packages: {} } }),
  )
  await p.reload()
  await p.locator('.unavailable').waitFor()
  assert.equal(await p.locator('[download]').count(), 0)
  await p.route('**/downloads/manifest.json', (route) => route.fulfill({ status: 503 }))
  await p.reload()
  await button(p, '重试').waitFor()
  await p.unroute('**/downloads/manifest.json')
  await button(p, '重试').click()
  await link('下载 Linux CLI').waitFor()
  assert.deepEqual(errors, [])
  if (release) console.log('PASS downloaded all three release archives with matching SHA-256 files')
  else if (portable) console.log('PASS downloaded real Windows ZIP and matching checksum')
  console.log(
    'PASS public and signed-in entry, 3 archives + hashes, 4 CLI commands, ' +
      layouts +
      ' layouts, desktop-only, CLI-only, retry and unconfigured server',
  )
} finally {
  await browser?.close()
  await f?.cleanup()
  await rm(dir, { recursive: true, force: true })
}
