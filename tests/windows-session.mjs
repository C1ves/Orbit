import { execFile, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, writeFile } from 'node:fs/promises'
import { createConnection, createServer } from 'node:net'
import { resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'
import { chromium } from 'playwright'
import assert from 'node:assert/strict'

export const executable = resolve(
  process.env.ORBIT_DESKTOP_EXE || '.local/desktop-test/Orbit.Desktop.exe',
)
export const button = (page, name) => page.getByRole('button', { name, exact: true }).first()
export async function waitUntil(check, label, ms = 15000) {
  const deadline = Date.now() + ms
  while (Date.now() < deadline) {
    if (await check()) return
    await delay(125)
  }
  assert.fail('Timed out waiting for ' + label)
}

// Only the test app goes through this loopback TCP link. Switching it off
// breaks existing sockets, including SSE and collaborative WebSockets. The
// regular browser and a real database remain online throughout.
export async function network(f) {
  const sockets = new Set()
  let allowed = true
  const gate = createServer((input) => {
    if (!allowed) {
      input.destroy()
      return
    }
    const output = createConnection({ host: '127.0.0.1', port: Number(new URL(f.address).port) })
    sockets.add(input)
    input.on('error', () => input.destroy())
    output.on('error', () => output.destroy())
    input.on('close', () => {
      sockets.delete(input)
      output.destroy()
    })
    output.on('close', () => input.destroy())
    input.pipe(output)
    output.pipe(input)
  })
  gate.listen(0, '127.0.0.1')
  await once(gate, 'listening')
  const origin = 'http://127.0.0.1:' + gate.address().port
  f.origins.push(origin)
  function cut() {
    allowed = false
    for (const socket of sockets) socket.destroy()
  }
  return {
    origin,
    cut,
    restore() {
      allowed = true
    },
    close() {
      cut()
      gate.close()
    },
  }
}
async function freePort() {
  const server = createServer()
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const port = server.address().port
  server.close()
  return port
}
export async function launchDesktop(server, profile, errors = [], program = executable) {
  // Chinese UI assertions must be independent of the Windows runner's language.
  await mkdir(profile, { recursive: true })
  await writeFile(resolve(profile, 'language.txt'), 'zh-CN', { flag: 'wx' }).catch((error) => {
    if (error.code !== 'EEXIST') throw error
  })
  const port = await freePort()
  const child = spawn(program, ['--server', server, '--profile-dir', profile, '--background'], {
    windowsHide: true,
    stdio: 'ignore',
    env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port=' + port },
  })
  await once(child, 'spawn')
  const address = 'http://127.0.0.1:' + port
  let browser, page
  const stop = async () => {
    if (child.exitCode !== null) return
    try {
      await promisify(execFile)(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-File',
          resolve('clients/windows/Packaging/Close-TestDesktop.ps1'),
          '-ProcessId',
          String(child.pid),
          '-Executable',
          program,
        ],
        { windowsHide: true, timeout: 20000 },
      )
    } finally {
      if (child.exitCode === null) child.kill()
      await browser?.close().catch(() => {})
    }
  }
  try {
    await waitUntil(
      async () => {
        assert.equal(child.exitCode, null, 'Orbit desktop exited before startup')
        return fetch(address + '/json/version')
          .then((r) => r.ok)
          .catch(() => false)
      },
      'WebView2 launch',
      30000,
    )
    browser = await chromium.connectOverCDP(address, { timeout: 10000 })
    await waitUntil(() => {
      page = browser
        .contexts()
        .flatMap((context) => context.pages())
        .find((p) => p.url().startsWith(server + '/'))
      return !!page
    }, 'local desktop UI')
    page.setDefaultTimeout(12000)
    page.on('pageerror', (e) => errors.push(e.message.slice(0, 240)))
    page.on('console', (m) => {
      if (
        m.type() === 'error' &&
        !m.text().includes('Failed to load resource') &&
        !m.text().includes('WebSocket connection')
      )
        errors.push(m.text().slice(0, 240))
    })
    return { page, stop, pid: child.pid }
  } catch (error) {
    await stop()
    throw error
  }
}

export async function signIn(page, credentials) {
  await page.getByLabel('用户名', { exact: true }).fill(credentials.name)
  await page.locator('input[type=password]').fill(credentials.password)
  await button(page, '登录').click()
  await page.locator('.home,.shell').first().waitFor()
}

// Wait for the actual landing page. Navigating to it here would hide failures
// when returning from a project, restarting offline or switching accounts.
export async function projectDirectory(page) {
  await page.locator('.home [data-section="projects"][aria-current="page"]').waitFor()
  await page.getByRole('heading', { name: '我的项目', exact: true }).waitFor()
}

// A cold start lands in the directory. Only the user's click should reopen
// the saved view, including when a previous release wrote the local copy.
export async function resumeProject(page, project, view) {
  await projectDirectory(page)
  const card = page.locator('.project-card.resumed')
  await card.waitFor()
  assert.equal(await card.count(), 1)
  assert.ok(
    await card.evaluate((el) => el === el.parentElement.querySelector('.project-card')),
    'the most recently opened project must come first',
  )
  assert.equal(
    await card.locator('.project-cache').getAttribute('aria-label'),
    '管理本机副本，项目 #' + project,
  )
  const entry = card.locator('button.entry')
  assert.ok(await entry.isEnabled(), 'the saved project is available')
  await entry.click()
  await page.locator('.shell').waitFor()
  assert.equal(new URL(page.url()).pathname.split('/')[3], view, 'the saved project view should open')
}

export async function openProjectView(page, project, view) {
  await projectDirectory(page)
  await page
    .locator('.project-card')
    .getByRole('button', { name: '项目操作，项目 #' + project, exact: true })
    .click()
  await page
    .getByRole('group', { name: '项目操作', exact: true })
    .locator('[data-destination="' + view + '"]')
    .click()
  await page.locator('.shell').waitFor()
}
