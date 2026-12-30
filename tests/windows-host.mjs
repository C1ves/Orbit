// Windows-only integration test of the published WPF executable and the actual
// installed WebView2 runtime. No real service, profile or credentials are used.
import assert from 'node:assert/strict'
import { spawn, execFile } from 'node:child_process'
import { once } from 'node:events'
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { resolve, dirname, basename } from 'node:path'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'
import { chromium } from 'playwright'
import { WebSocketServer } from 'ws'

const exe = resolve(process.env.ORBIT_WINDOWS_EXE || '.local/desktop-test/Orbit.Desktop.exe')
const stop = resolve('clients/windows/Packaging/Close-TestDesktop.ps1')

async function listen(server) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return 'http://127.0.0.1:' + server.address().port
}

async function unusedPort() {
  const socket = createServer()
  const url = await listen(socket)
  await new Promise((accept) => socket.close(accept))
  return new URL(url).port
}

function launch(origin, profile, port, { program = exe, env = {} } = {}) {
  const options = { ...process.env, ...env }
  delete options.ORBIT_API_TOKEN
  if (port) options.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = '--remote-debugging-port=' + port
  return spawn(program, ['--server', origin, '--profile-dir', profile, '--background'], {
    windowsHide: true,
    env: options,
    stdio: 'ignore',
  })
}

async function shortLaunch(origin, profile, options) {
  const proc = launch(origin, profile, undefined, options)
  try {
    const [code] = await once(proc, 'exit', { signal: AbortSignal.timeout(8000) })
    return code
  } finally {
    if (proc.exitCode == null) proc.kill()
  }
}

function testWindow(proc, ...options) {
  return promisify(execFile)(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-File',
      stop,
      '-ProcessId',
      String(proc.pid),
      '-Executable',
      exe,
      ...options,
    ],
    { windowsHide: true, timeout: 15000 },
  )
}

const requestClose = (proc, noWait = false) => testWindow(proc, ...(noWait ? ['-NoWait'] : []))

async function desktop(origin, profile, run) {
  const port = await unusedPort()
  const endpoint = 'http://127.0.0.1:' + port
  const proc = launch(origin, profile, port)
  let browser
  try {
    const deadline = Date.now() + 20000
    while (Date.now() < deadline) {
      if (proc.exitCode != null) throw Error('Orbit closed during startup, code ' + proc.exitCode)
      const tabs = await fetch(endpoint + '/json/list')
        .then((r) => r.json())
        .catch(() => [])
      if (tabs.some((tab) => tab.type === 'page' && tab.url.startsWith(origin + '/'))) break
      await delay(100)
    }
    browser = await chromium.connectOverCDP(endpoint, { timeout: 3000 })
    const page = browser.contexts()[0].pages()[0]
    await page.locator('input[autocomplete="username"]').first().waitFor({ timeout: 15000 })
    assert.equal(new URL(page.url()).origin, origin)
    assert.equal(await page.evaluate(() => window.isSecureContext && !document.hidden), true)
    await run(page, browser, proc)
  } finally {
    await browser?.close()
    if (proc.exitCode == null) {
      try {
        await requestClose(proc)
      } finally {
        if (proc.exitCode == null) proc.kill()
      }
    }
  }
}

const fileName = '项目 资料.初稿.tar.gz'
async function service(t) {
  const visits = []
  const server = createServer((req, res) => {
    visits.push(req.url)
    res.setHeader('Cache-Control', 'no-store')
    if (req.url === '/api/me') res.statusCode = 401
    if (req.url === '/api/fixture') {
      res.setHeader('Set-Cookie', 'orbit=fixture; HttpOnly; Path=/; Max-Age=600; SameSite=Lax')
    }
    if (req.url === '/api/stream') {
      res.setHeader('Content-Type', 'text/event-stream')
      return res.end('data: connected\n\n')
    }
    if (req.url.startsWith('/api/projects/5/files/12/content?mode=download')) {
      res.setHeader('Content-Type', 'application/octet-stream')
      res.setHeader(
        'Content-Disposition',
        "attachment; filename*=UTF-8''" + encodeURIComponent(fileName),
      )
      return res.end('file payload')
    }
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify({ step: null, origin: req.headers.origin, hasCookie: !!req.headers.cookie }))
  })
  const sockets = new WebSocketServer({ server, path: '/collab' })
  sockets.on('connection', (ws, request) => {
    ws.send(request.headers.cookie ? request.headers.origin : 'missing cookie')
  })
  const origin = await listen(server)
  const shutdown = async () => {
    if (!server.listening) return
    for (const ws of sockets.clients) ws.terminate()
    sockets.close()
    server.closeAllConnections()
    await new Promise((ok) => server.close(ok))
  }
  t.after(shutdown)
  return { origin, visits, shutdown }
}

async function download(page, browser, directory) {
  const session = await browser.newBrowserCDPSession()
  await session.send('Browser.setDownloadBehavior', {
    behavior: 'allow',
    downloadPath: directory,
    eventsEnabled: true,
  })
  for (const [name, text] of [
    [fileName, 'file payload'],
    ['会议 纪要.md', 'document payload'],
  ]) {
    await page.evaluate(
      ({ name, text }) => {
        const link = document.createElement('a')
        link.href = name.endsWith('.md')
          ? URL.createObjectURL(new Blob([text], { type: 'text/markdown' }))
          : '/api/projects/5/files/12/content?mode=download&user=7'
        link.download = name
        link.textContent = name
        link.style = 'position:fixed;top:0;left:0;z-index:9999'
        document.body.append(link)
      },
      { name, text },
    )
    const received = page.waitForEvent('download', { timeout: 5000 })
    await page.getByText(name, { exact: true }).click()
    const item = await received
    assert.equal(item.suggestedFilename(), name)
    assert.equal(await item.failure(), null)
    assert.equal(await readFile(resolve(directory, name), 'utf8'), text)
    await page.getByText(name, { exact: true }).evaluate((link) => link.remove())
  }
  await session.detach()
}

test(
  'Windows host loads local assets, isolates services and signs out offline',
  {
    skip: process.platform !== 'win32',
    timeout: 120000,
  },
  async (t) => {
    const base = resolve('.local')
    await mkdir(base, { recursive: true })
    const temp = await mkdtemp(resolve(base, 'host-smoke-'))
    const profile = resolve(temp, '隔离 配置')
    t.after(async () => {
      if (dirname(temp) === base && basename(temp).startsWith('host-smoke-'))
        await rm(temp, { recursive: true, force: true, maxRetries: 8, retryDelay: 300 })
    })
    const a = await service(t)
    const b = await service(t)
    // A user may open just the EXE from the ZIP, or lack WebView2. The
    // off-screen host exits with code 3 when it would show the recovery UI.
    // The empty WebView2 folder overrides discovery only in this child.
    const alone = resolve(temp, 'Orbit.Desktop.exe')
    const empty = resolve(temp, 'no-runtime')
    await copyFile(exe, alone)
    await mkdir(empty)
    assert.equal(await shortLaunch(a.origin, resolve(temp, 'no-web'), { program: alone }), 3)
    assert.equal(
      await shortLaunch(a.origin, resolve(temp, 'without-webview'), {
        env: { WEBVIEW2_BROWSER_EXECUTABLE_FOLDER: empty },
      }),
      3,
    )
    assert.deepEqual(a.visits, [], 'startup failure must not fall back to loading a remote page')
    for (const invalid of [
      'http://example.invalid',
      'https://example.invalid/project',
      a.origin + '?project=2',
    ])
      assert.equal(await shortLaunch(invalid, profile), 2)

    await desktop(a.origin, profile, async (page, browser, proc) => {
      assert.equal(await shortLaunch(b.origin, profile), 0)
      assert.deepEqual(b.visits, [])
      const theme = page.locator('.auth-mast .theme-toggle')
      const initial = await page.locator('html').getAttribute('data-theme')
      for (const mode of [initial === 'light' ? 'dark' : 'light', initial]) {
        const response = page.waitForResponse(a.origin + '/__orbit/theme/' + mode, { timeout: 5000 })
        await theme.click()
        assert.equal((await response).status(), 204, 'window theme handled by the local host')
        assert.equal(await page.locator('html').getAttribute('data-theme'), mode)
        await testWindow(proc, '-CheckFrame')
      }
      const bootstrap = await page.evaluate(async () => {
        localStorage.setItem('host-test', 'first')
        const meta = await (await fetch('/api/fixture', { method: 'POST' })).json()
        const seen = await (await fetch('/api/status')).json()
        const stream = await new Promise((ok, reject) => {
          const source = new EventSource('/api/stream')
          source.onmessage = (e) => {
            source.close()
            ok(e.data)
          }
          source.onerror = () => {
            source.close()
            reject(Error('SSE unavailable'))
          }
        })
        const room = await new Promise((ok, reject) => {
          const socket = new WebSocket('ws://' + location.host + '/collab')
          socket.onmessage = (e) => {
            socket.close()
            ok(e.data)
          }
          socket.onerror = () => reject(Error('WebSocket unavailable'))
        })
        return [meta.origin, seen.hasCookie, stream, room, document.cookie]
      })
      assert.deepEqual(bootstrap, [a.origin, true, 'connected', a.origin, ''])
      await download(page, browser, temp)
      const asset = await page.evaluate(async () => {
        const html = await fetch('/p/abcdefgh/doc/12345678')
        const missing = await fetch('/assets/missing.js')
        const script = await fetch(document.querySelector('script[src]').src)
        return {
          html: html.status,
          type: html.headers.get('content-type'),
          policy: html.headers.get('content-security-policy'),
          script: script.status,
          missing: missing.status,
        }
      })
      assert.equal(asset.html, 200)
      assert.match(asset.type, /^text\/html/)
      assert.match(asset.policy, /default-src 'none'/)
      assert.equal(asset.script, 200)
      assert.equal(asset.missing, 404)
      assert.equal(
        a.visits.some((path) => !path.startsWith('/api/')),
        false,
      )
    })

    await desktop(b.origin, profile, async (page) => {
      const state = await page.evaluate(async () => [
        localStorage.getItem('host-test'),
        (await (await fetch('/api/status')).json()).hasCookie,
      ])
      assert.deepEqual(state, [null, false])
    })
    await a.shutdown()
    await desktop(a.origin, profile, async (page) => {
      assert.equal(await page.evaluate(() => localStorage.getItem('host-test')), 'first')
      const cookies = async () => (await page.context().cookies()).map((c) => c.name)
      assert.deepEqual(await cookies(), ['orbit'])
      const loaded = page.waitForEvent('load', { timeout: 8000 })
      await page.evaluate(() => location.replace('/__orbit/signout'))
      await loaded
      assert.deepEqual(await cookies(), [])
      assert.equal(new URL(page.url()).pathname, '/login')
    })
    await desktop(a.origin, profile, async (page) => {
      assert.deepEqual(await page.context().cookies(), [])
    })
    await desktop(a.origin.replace('http:', 'https:'), profile, async (page, _, proc) => {
      const worker = (await readdir(resolve(dirname(exe), 'web/assets'))).find((name) =>
        /^pdf\.worker\..*\.mjs$/.test(name),
      )
      assert.ok(worker)
      const ready = await page.evaluate(
        (name) =>
          new Promise((ok, reject) => {
            const pdf = new Worker('/assets/' + name, { type: 'module' })
            const timer = setTimeout(() => reject(Error('PDF worker timeout')), 5000)
            pdf.onmessage = (e) => {
              clearTimeout(timer)
              pdf.terminate()
              ok(e.data.action)
            }
            pdf.onerror = () => reject(Error('PDF worker failed'))
          }),
        worker,
      )
      assert.equal(ready, 'ready')

      // A cancelled close must keep the page and allow a later normal close.
      await page.locator('input[autocomplete="username"]').first().click()
      await page.evaluate(() => {
        window.onbeforeunload = (e) => {
          e.preventDefault()
          e.returnValue = true
        }
      })
      const prompt = page.waitForEvent('dialog', { timeout: 8000 })
      await requestClose(proc, true)
      const dialog = await prompt
      assert.equal(dialog.type(), 'beforeunload')
      await dialog.dismiss()
      await page.evaluate(() => {
        window.onbeforeunload = null
      })
      assert.equal(proc.exitCode, null)
    })
  },
)
