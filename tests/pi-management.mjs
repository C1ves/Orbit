import undici from 'undici'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { createCanvas, loadImage } from '@napi-rs/canvas'
import { projectFlow, click, button } from './pi-workspace.mjs'
import { login } from './pi-session.mjs'
import { select } from './select.mjs'
import { host, sample, resultURL, completions, messages, privateMarker } from './deepseek-wire.mjs'

const root = 'test-results/pi-management/'
await mkdir(root, { recursive: true })
const width = async (page, w, theme = 'light') => {
  await page.setViewportSize({ width: w, height: w < 500 ? 800 : 920 })
  await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' })
}
const shot = async (page, name) => {
  await page.evaluate(() => document.fonts.ready)
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  )
  const mask = [page.locator('[data-private]')]
  const password = page.locator('input[type=password]')
  if (await password.evaluateAll((items) => items.some((el) => !!el.value))) mask.push(password)
  await page.screenshot({
    path: root + name + '.png',
    animations: 'disabled',
    mask,
    maskColor: '#8a8d95',
  })
  assert.ok(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    name + ' overflow',
  )
}
const secretA = randomUUID(),
  secretB = randomUUID(),
  rotated = randomUUID()
const label = '春季活动筹备 · 对照与核实'
const question = '请联网查询 Node.js 最新版本并附来源'
const internal = '汇总本项目未完成任务'
const webAddress = host + '/v1/tools/search'
const pageData = (page) => page.locator('.project-pi')
const submit = async (page) => page.locator('dialog .primary').click()

// The transport observes the SDK's actual output. Record symbolic fixture
// identities only; keep ephemeral credentials out of evidence and errors.
const records = [],
  searches = [],
  errors = []
let holdSearch,
  turn = 0
async function synthetic(input, options) {
  const req = new Request(input, options)
  const body = await req.json()
  const key = req.headers.get('x-api-key') ?? req.headers.get('authorization')?.replace(/^Bearer /, '')
  const owner = key === secretA ? 'A' : key === secretB ? 'B' : key === rotated ? 'A2' : undefined
  if (!owner || options.redirect !== 'error' || !options.dispatcher) errors.push('unexpected transport')
  if (req.url === webAddress) {
    searches.push({ owner, body })
    if (holdSearch)
      await Promise.race([
        holdSearch.promise,
        new Promise((resolve) => req.signal.addEventListener('abort', resolve, { once: true })),
      ])
    return Response.json(sample)
  }
  const { origin, pathname } = new URL(req.url)
  const chat = pathname === '/chat/completions'
  if (origin !== host || (!chat && pathname !== '/anthropic/v1/messages'))
    errors.push('unexpected endpoint')
  if ((owner === 'B') === chat) errors.push('wrong project credential')
  const has = (name) => body.tools?.some((t) => (t.name || t.function?.name) === name)
  const last = body.messages.at(-1)
  const text = JSON.stringify(last.content)
  const result =
    last.role === 'tool'
      ? last.content
      : Array.isArray(last.content)
        ? last.content.find((p) => p.type === 'tool_result')?.content
        : undefined
  let answer = { text: 'OK' }
  const picture = Array.isArray(last.content)
    ? last.content.find((p) => p.type === 'image_url' || p.type === 'image')
    : undefined
  const imageData = picture?.source?.data || picture?.image_url?.url?.split(',')[1]
  if (imageData) {
    const image = await loadImage(Buffer.from(imageData, 'base64'))
    const ctx = createCanvas(384, 96).getContext('2d')
    ctx.drawImage(image, 0, 0)
    answer.text = ''
    for (let i = 0; i < 4; i++) {
      const [r, g, b] = ctx.getImageData(i * 96 + 48, 48, 1, 1).data
      answer.text += r > 150 ? (g > 150 ? '黄' : '红') : b > 150 ? '蓝' : '绿'
    }
  } else if (has('read_sample')) {
    answer = result ? { text: JSON.stringify(result) } : { name: 'read_sample', args: {} }
  } else if (result) {
    answer = JSON.stringify(result).includes('nodejs.org')
      ? { text: '已找到 Node 发布记录 [1]。' }
      : { text: '清单中暂无未完成任务。' }
  } else if (text.includes(question)) {
    answer = has('web_search')
      ? { name: 'web_search', args: { query: 'Node.js latest version' } }
      : { text: '没有进行网络核实。' }
  } else if (text.includes(internal)) answer = { name: 'project_stats', args: {} }
  else if (text.includes('核对接收方')) answer = { text: '本项目已收到。' }
  records.push({
    owner,
    chat,
    thinking: body.thinking?.type,
    effort: body.reasoning_effort || body.output_config?.effort,
    search: !!has('web_search'),
    sample: !!has('read_sample'),
    internal: text.includes('春季校园游园会'),
  })
  return (chat ? completions : messages)(body.model, {
    ...answer,
    thinking: body.thinking?.type === 'enabled',
    id: 'tool_' + ++turn,
  })
}

process.env.PI_MODE = 'live'
await projectFlow(
  async ({ a, joinProject, f, base }) => {
    process.env.PI_TRUSTED_HOSTS = 'api.deepseek.com'
    undici.fetch = synthetic
    const request = async (page, path, data, method = 'POST') => {
      const res = await page.request.fetch(f.address + '/api' + path, {
        method,
        headers: { origin: f.address, 'x-orbit': '1' },
        data,
      })
      assert.equal(res.status(), 200, path)
      const body = await res.text()
      for (const key of [secretA, secretB, rotated, privateMarker])
        assert.ok(!body.includes(key), 'masked ' + path)
      return JSON.parse(body)
    }
    const get = (page, path) => request(page, path, undefined, 'GET')
    const P = base.slice(4)
    const Q = '/projects/' + (await request(a, '/projects', { name: '秋季校园游园会' })).id
    const path = (p, suffix = 'settings/pi') =>
      f.address + '#' + p.slice('/projects'.length) + '/' + suffix
    const b = await joinProject('张静')
    const manager = await joinProject('罗青'),
      peer = await joinProject('李诗')
    const platform = await login(f, { name: 'operator', password: randomUUID() }, 'register')
    const admin = (await platform('/me')).user.id
    await f.db.query('UPDATE users SET admin=true WHERE id=$1', [admin])
    const ids = []
    for (const page of [manager, peer]) {
      const id = (await get(page, '/me')).user.id
      ids.push(id)
      await request(a, P + '/members/' + id + '/role', { role: 'admin', version: 1 }, 'PATCH')
    }
    const { code } = await request(a, Q + '/invites', {})
    for (const page of [manager, b]) await request(page, '/projects/join', { code })
    assert.equal((await get(manager, P + '/assistant')).manage, true)
    assert.equal((await get(manager, Q + '/assistant')).manage, false)
    await platform(P + '/assistant/manage', null, 404)
    await platform(Q + '/assistant/manage', null, 404)
    const panel = button(b, 'Pi 助手')
    const nav = b.getByRole('navigation', { name: '工作区' })
    const chatLink = button(nav, 'Pi 对话')
    await b.goto(path(P, 'settings/pi'))
    await b.waitForURL('**/settings/general')
    assert.equal(
      await b
        .locator('.setup-side button')
        .filter({ hasText: /Pi|存储|项目管理/ })
        .count(),
      0,
    )
    assert.equal(await b.locator('.project-pi').count(), 0)
    assert.equal(await panel.count(), 0)
    assert.equal(await chatLink.count(), 0)
    await b.keyboard.press('Control+k')
    await b.locator('.commands input').waitFor()
    assert.equal(await b.locator('.commands').getByText('Pi 项目助手').count(), 0)
    await b.keyboard.press('Escape')
    await b.goto(path(P, 'pi'))
    await b.getByText('本项目尚未启用 Pi').waitFor()
    assert.equal(await button(b, '配置 Pi').count(), 0)
    assert.equal(await b.locator('.composer,.blank span,.unavailable p').count(), 0)
    assert.equal(await button(b, '新对话').count(), 0)
    await b.goto(path(P, 'board'))
    await b.locator('.board').waitFor()
    await manager.goto(path(P, 'pi'))
    await click(manager, '配置 Pi')
    const settings = async (page, p, anthropic, secret) => {
      await page.goto(path(p))
      await page.getByText('尚未接入模型').waitFor()
      await click(page, '添加模型')
      if (anthropic) await select(page, '协议', 'Anthropic Messages')
      await click(page, '填入 DeepSeek 地址')
      await page.getByLabel('显示名称').fill(label)
      assert.ok(await page.getByLabel('默认开启深度思考').isChecked())
      assert.ok(await page.getByLabel('默认开启联网搜索').isChecked())
      await page
        .locator('dialog')
        .getByText(/独立计费/)
        .waitFor()
      await width(page, anthropic ? 390 : 1280, anthropic ? 'dark' : 'light')
      await shot(page, anthropic ? 'messages-config-390' : 'chat-config-1280')
      await width(page, 1280)
      const before = records.length
      await page.getByLabel('API Key').fill(secret)
      await submit(page)
      await page.locator('.project-pi .model').waitFor()
      assert.equal(records.length, before)
      // Test failed probes through the actual settings UI. A transport error
      // must not be misdiagnosed as a bad key or silently trigger a retry.
      let attempts = 0
      undici.fetch = async () => {
        attempts++
        if (anthropic) return new Response(privateMarker, { status: 401 })
        throw new TypeError('fetch failed', {
          cause: new undici.errors.InvalidArgumentError('invalid onRequestStart method'),
        })
      }
      try {
        await click(page, '测试模型')
        await click(page, '发送测试')
        const failure = page.locator('.model-detail .error')
        await failure.filter({ hasText: anthropic ? /（401）/ : /服务器请求组件不兼容/ }).waitFor()
        assert.equal(attempts, 1)
        assert.equal(await page.locator('.model-detail').getByText('未验证', { exact: true }).count(), 1)
        assert.equal(
          await page
            .locator('.model-detail')
            .getByText(/流式未通过|工具未通过/)
            .count(),
          0,
        )
        assert.ok(!(await failure.innerText()).includes(privateMarker))
        if (!anthropic) assert.doesNotMatch(await failure.innerText(), /密钥|Key|超时/)
        await width(page, 320, anthropic ? 'dark' : 'light')
        await shot(page, anthropic ? 'auth-error-320' : 'transport-error-320')
        await width(page, 1280)
      } finally {
        undici.fetch = synthetic
      }
      await click(page, '测试模型')
      const dialog = page.getByRole('dialog')
      await dialog.getByText(anthropic ? /deepseek\.com\/anthropic/ : /api\.deepseek\.com/).waitFor()
      await click(page, '发送测试')
      await page.getByText('测试通过', { exact: true }).waitFor()
      await page.getByText('识图通过', { exact: true }).waitFor()
      assert.ok(records.slice(before).every((r) => !r.internal))
      const saved = await get(page, p + '/assistant/manage')
      assert.equal(saved.settings.mode, 'off')
      assert.ok(saved.connections[0].configured)
      const entry = saved.models[0]
      assert.equal(entry.name, label)
      assert.equal(entry.protocol, anthropic ? 'anthropic-messages' : 'openai-completions')
      assert.deepEqual(entry.features, { thinking: true, webSearch: true })
      await click(page, '设为默认')
      await click(page, '开启 Pi')
      await dialog.getByText(/独立计费/).waitFor()
      await click(page, '确认开启')
      await page.getByText('Pi 已开启', { exact: true }).waitFor()
      await shot(page, anthropic ? 'messages-tested' : 'chat-tested')
      return entry
    }
    const first = await settings(manager, P, false, secretA)
    const second = await settings(a, Q, true, secretB)
    assert.notEqual(first.connection, second.connection)
    await panel.waitFor()
    await chatLink.click()
    await b.getByLabel('发消息').waitFor()
    await width(b, 1280)
    await b.getByRole('button', { name: '深度思考', pressed: true }).waitFor()
    await b.getByRole('button', { name: '联网搜索', pressed: true }).waitFor()
    await shot(b, 'composer-1280')
    const box = b.getByLabel('发消息')
    const press = async (text) => {
      await box.fill(text)
      await box.press('Enter')
    }
    const confirm = b.getByRole('dialog', { name: '确认本次发送范围' })
    await press(question)
    await confirm.getByText(/api\.deepseek\.com/).waitFor()
    await confirm.getByText(/任务、文档与白板/).waitFor()
    await shot(b, 'first-recipient')
    await click(b, '取消')
    assert.equal(await box.inputValue(), question)
    assert.equal(searches.length, 0)
    holdSearch = Promise.withResolvers()
    await box.press('Enter')
    await click(b, '确认并发送')
    await b.getByText('正在搜索网页', { exact: true }).waitFor()
    await shot(b, 'searching')
    holdSearch.resolve()
    holdSearch = null
    const web = b.locator('.web-sources')
    await web.locator('summary').click()
    assert.equal(await web.getByRole('link').getAttribute('href'), resultURL)
    assert.equal(searches.length, 1)
    assert.deepEqual(searches[0], { owner: 'A', body: { query: 'node.js latest version', count: 5 } })
    await shot(b, 'web-sources')
    await press(internal)
    await b.getByText('清单中暂无未完成任务。').waitFor()
    assert.equal(searches.length, 1)
    for (const w of [390, 320]) {
      await width(b, w, w === 320 ? 'dark' : 'light')
      const compact = b.locator('.composer .compact')
      await compact.click()
      const menu = b.locator('.feature-menu')
      await menu.getByRole('switch', { name: '联网搜索', checked: true }).waitFor()
      const rect = await menu.boundingBox()
      assert.ok(rect.x >= 0 && rect.x + rect.width <= w)
      assert.ok(
        await b.locator('.scope .select-value').evaluate((el) => el.scrollWidth <= el.clientWidth),
        'scope stays legible',
      )
      await shot(b, 'feature-menu-' + w)
      await b.keyboard.press('ArrowDown')
      if (w === 320) await b.keyboard.press('Space')
      await b.keyboard.press('Escape')
      await menu.waitFor({ state: 'hidden' })
      assert.ok(await compact.evaluate((el) => document.activeElement === el))
    }
    await width(b, 1280)
    await b.getByRole('button', { name: '联网搜索', pressed: false }).waitFor()
    await click(b, '深度思考')
    await b.reload()
    await b.getByRole('button', { name: '深度思考', pressed: false }).waitFor()
    await b.getByRole('button', { name: '联网搜索', pressed: false }).waitFor()
    await press(question)
    await b
      .locator('.answer')
      .last()
      .getByText(/本次未联网核实/)
      .waitFor()
    assert.equal(searches.length, 1)
    assert.equal(records.at(-1).thinking, 'disabled')
    assert.equal(records.at(-1).search, false)
    await b.goto(path(Q, 'pi'))
    await b.getByRole('button', { name: '联网搜索', pressed: true }).waitFor()
    await press(question)
    await click(b, '确认并发送')
    await web.waitFor()
    assert.equal(searches.at(-1).owner, 'B')
    assert.equal(records.at(-1).chat, false)
    assert.equal(records.at(-1).effort, 'high')
    await b.goto(path(P, 'pi'))
    await box.fill('保留草稿，重新核对接收方')
    const before = records.length
    await click(manager, '编辑')
    await click(manager, '仅更换此模型密钥')
    await manager.getByLabel('API Key', { exact: true }).fill(rotated)
    await manager.getByLabel('同时关闭本项目 Pi').check()
    await click(manager, '保存修改')
    await manager.getByText('未测试', { exact: true }).waitFor()
    await b.getByText('本项目尚未启用 Pi').waitFor()
    assert.doesNotMatch(await b.locator('.assistant').innerText(), /草稿|未发送|保留在当前/)
    assert.equal(await b.locator('.composer').count(), 0)
    assert.equal(await chatLink.count(), 0)
    await button(nav, 'Pi 历史').waitFor()
    assert.equal(await button(b, '新对话').count(), 0)
    assert.equal(records.length, before)
    const unchanged = await get(a, Q + '/assistant/manage')
    assert.equal(unchanged.settings.mode, 'live')
    assert.equal(unchanged.models[0].revision, second.revision)
    await click(manager, '测试模型')
    await click(manager, '发送测试')
    await manager.getByText('测试通过', { exact: true }).waitFor()
    await click(manager, '开启 Pi')
    await click(manager, '确认开启')
    await box.waitFor()
    await chatLink.waitFor()
    assert.equal(await box.inputValue(), '保留草稿，重新核对接收方')
    await box.press('Enter')
    await confirm.waitFor()
    await click(b, '确认并发送')
    await b.getByText('本项目已收到。').waitFor()
    assert.equal(records.at(-1).owner, 'A2')
    await click(manager, '调用记录')
    await manager.locator('.calls article').first().waitFor()
    const usage = manager.locator('.call-summary')
    await usage.getByRole('button', { name: '联网搜索', exact: true }).click()
    await usage.locator('.bars button').last().click()
    await usage.getByRole('button', { name: '清除时段筛选' }).waitFor()
    const slice = new URLSearchParams(manager.url().split('?').at(-1))
    const expected = await get(
      manager,
      P +
        '/assistant/manage/calls?' +
        new URLSearchParams({
          period: 'custom',
          from: slice.get('sliceFrom'),
          to: slice.get('sliceTo'),
        }),
    )
    await manager.waitForFunction(
      (n) =>
        !document.querySelector('.calls[aria-busy=true]') &&
        document.querySelectorAll('.calls article').length === n,
      expected.rows.length,
    )
    await usage.getByRole('button', { name: '清除时段筛选' }).click()
    const info = await pageData(manager).innerText()
    for (const value of [question, internal, privateMarker, secretA, secretB, rotated])
      assert.ok(!info.includes(value))
    const totals = await get(manager, P + '/assistant/manage/overview')
    assert.equal(totals.searches, 1)
    assert.equal((await get(a, Q + '/assistant/manage/overview')).searches, 1)
    assert.equal((await platform('/admin/overview')).searches, 2)
    assert.deepEqual(errors, [])
    assert.ok(!(await b.locator('body').innerText()).includes(privateMarker))
    await click(manager, '模型')
    await click(manager, '编辑')
    await click(manager, '仅更换此模型密钥')
    await manager.getByLabel('API Key', { exact: true }).fill(randomUUID())
    await request(a, P + '/members/' + ids[0] + '/role', { role: 'member', version: 2 }, 'PATCH')
    await pageData(manager).waitFor({ state: 'detached' })
    assert.equal(await manager.getByLabel('API Key', { exact: true }).count(), 0)
    assert.equal((await get(manager, P + '/assistant')).manage, false)
    assert.equal((await get(peer, P + '/assistant/manage')).settings.mode, 'live')
    assert.equal((await get(peer, P + '/assistant/manage')).models[0].name, label)
    console.log(
      'PASS role downgrade dismisses the unsaved credential editor, peer management remains available',
    )
    console.log(
      'PASS same-name Chat/Messages project isolation, masked credentials, synthetic vision, typed defaults and on-demand search, verified links and narrow keyboard menu',
    )
    console.log(
      'PASS manager rotation preserves the other project, drafts require a fresh recipient, totals and history remain private',
    )
  },
  { seedModel: false },
)
