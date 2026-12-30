import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createCanvas } from '@napi-rs/canvas'
import { chromium } from 'playwright'
import { fixture } from './fixture.mjs'
import { login } from './pi-session.mjs'
import { linkMap } from './urls.mjs'

process.env.PI_MODE = 'off'
const f = await fixture()
let browser
try {
  const password = randomUUID()
  const name = 'lin_' + 'w'.repeat(20)
  const nickname = '林夏 · 产品设计与研发团队'.repeat(2)
  const api = await login(f, { name, nickname, password }, 'register')
  const peer = await login(f, { name: 'chen_wei', nickname: '陈苇', password: randomUUID() }, 'register')
  const make = async (name) => ({ name, ...(await api('/projects', { name })) })
  const duplicate = await make('跨团队共建计划')
  const archived = await make(duplicate.name)
  await make('资料归档')
  await make('周末设计市集')
  const english = await make(
    'InternationalResearchCollaborationProgrammeAccessibilityReviewAndCrossPlatformIntegrationChecklistQ4',
  )
  const wide = await make('一期公共交通整改计划'.repeat(9) + '验收记录与交付（甲）')
  const { user, projects } = await api('/me')
  await api('/projects/' + archived.id + '/archive', {
    version: projects.find((p) => p.id === archived.id).version,
    password,
  })
  await peer('/projects/join', await api('/projects/' + wide.id + '/invites', {}))
  const urls = await linkMap(f)
  browser = await chromium.launch({ channel: process.env.ORBIT_BROWSER || 'chrome' })
  const failures = []
  const p = await browser.newPage({
    locale: 'zh-CN',
    viewport: { width: 1280, height: 860 },
    reducedMotion: 'no-preference',
  })
  p.on('pageerror', (e) => failures.push(e.message))
  p.setDefaultTimeout(7500)
  const panel = p.locator('.profile-page')
  const button = (name, scope = panel) => scope.getByRole('button', { name, exact: true })
  async function settle() {
    await p.evaluate(async () => {
      await document.fonts.ready
      await Promise.all(
        document
          .getAnimations()
          .filter((a) => a.effect.getTiming().iterations === 1)
          .map((a) => a.finished.catch(() => {})),
      )
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
    })
  }
  async function check(label) {
    await settle()
    const issues = await panel.evaluate((panel) => {
      const issues = []
      for (const el of [
        panel,
        ...panel.querySelectorAll(
          'dialog,.modal,.profile-scroll,.hero,.identity,.portrait,.shared,.project-line,.open-project,.project-title,.project-meta,.project-name,footer,.crop,.zoom',
        ),
      ]) {
        const box = el.getBoundingClientRect()
        if (
          box.width &&
          (box.left < -1 || box.right > innerWidth + 1 || el.scrollWidth > el.clientWidth + 1)
        )
          issues.push(el.className + ' horizontal overflow')
        if (el.matches('footer,dialog') && (box.top < -1 || box.bottom > innerHeight + 1))
          issues.push(el.className + ' outside viewport')
        if (el.matches('.project-name')) {
          const toggle = el
            .closest('.project-line')
            .querySelector('.name-toggle')
            ?.getBoundingClientRect()
          if (toggle && toggle.left < box.right && toggle.bottom > box.top && toggle.top < box.bottom)
            issues.push('toggle obscures project name')
        }
      }
      return issues
    })
    assert.deepEqual(issues, [], label)
  }
  async function open(account) {
    await p
      .context()
      .addCookies([{ name: 'orbit', value: account.cookie.split('=')[1], url: f.address }])
    await p.goto(f.address + '/?profile=' + user.id)
    await panel.locator('.shared').waitFor()
    await settle()
  }
  const focused = async (locator) =>
    assert.ok(await locator.evaluate((el) => el === document.activeElement))
  await open(api)
  assert.equal(await panel.locator('.project-number').count(), 2)
  assert.equal(await panel.locator('.archived').count(), 1)
  assert.equal(await panel.locator('.project-mark').count(), projects.length)
  const links = panel.locator('.open-project')
  const size = (hasText) => links.filter({ hasText }).boundingBox()
  const weekend = await size('周末设计市集')
  const records = await size('资料归档')
  const long = await size('一期公共交通整改计划')
  assert.equal(weekend.y, records.y, 'short project names fit side by side')
  assert.ok(long.width > weekend.width * 1.9, 'a long project uses the full line before eliding')
  const search = panel.getByRole('searchbox')
  const initialTop = (await search.boundingBox()).y
  const stableSearch = async () => {
    await settle()
    assert.ok(Math.abs((await search.boundingBox()).y - initialTop) <= 1, 'search field moved')
  }
  await search.fill('#' + duplicate.id)
  assert.equal(await panel.locator('.open-project').count(), 1)
  assert.equal(await panel.locator('.project-number').textContent(), '项目 #' + duplicate.id)
  await stableSearch()
  await search.fill('no match')
  await panel.getByText('没有符合条件的项目').waitFor()
  await stableSearch()
  await search.press('Escape')
  await focused(search)
  assert.equal(await search.inputValue(), '')
  await stableSearch()
  // Reverse the edit animation part-way through. There must only be one
  // interactive screen, even as the dialog returns to its earlier height.
  const reversed = await panel.evaluate(async (element) => {
    const next = () => new Promise((done) => requestAnimationFrame(done))
    const frame = element.querySelector('.modal')
    const transition = () => frame.getAnimations().find((a) => a.id === 'orbit-profile-size')
    element.querySelector('.edit').click()
    await next()
    const opening = transition()
    if (!opening || document.activeElement.id !== 'profile-nickname') return false
    opening.pause()
    opening.currentTime = 75
    const height = frame.offsetHeight
    element.querySelector('footer button').click()
    await next()
    const first = transition()?.effect.getKeyframes()[0]
    return first && Math.abs(parseFloat(first.height) - height) < 2
  })
  assert.equal(reversed, true)
  await settle()
  await focused(button('编辑资料'))
  assert.equal(await panel.locator('form').count(), 0)
  for (const [font, width, height, colorScheme] of [
    ['small', 1280, 800, 'light'],
    ['normal', 900, 510, 'dark'],
    ['large', 390, 734, 'light'],
    ['larger', 320, 520, 'dark'],
  ]) {
    await p.setViewportSize({ width, height })
    await p.emulateMedia({ colorScheme, reducedMotion: width < 400 ? 'reduce' : 'no-preference' })
    await p.evaluate((font) => {
      localStorage.setItem('orbit-font', font)
      window.dispatchEvent(new StorageEvent('storage', { key: 'orbit-font' }))
    }, font)
    await check(font + ' width ' + width)
    for (const project of [wide, english]) {
      const toggle = button('展开完整项目名称，项目 #' + project.id)
      await toggle.press('Enter')
      const expanded = panel.locator('.show-name .project-name')
      assert.equal(await expanded.textContent(), project.name)
      assert.ok(
        await expanded.evaluate(
          (el) =>
            el.clientHeight > parseFloat(getComputedStyle(el).lineHeight) + 1 &&
            el.scrollHeight <= el.clientHeight + 1,
        ),
      )
      await check('expanded ' + font)
      await button('收起项目名称，项目 #' + project.id).press('Enter')
    }
  }
  await button('编辑资料').click()
  const nick = panel.locator('#profile-nickname')
  await focused(nick)
  assert.equal(
    await panel.evaluate((el) =>
      el.getAnimations({ subtree: true }).some((a) => a.id === 'orbit-profile-size'),
    ),
    false,
  )
  await check('editing')
  await nick.fill('👨‍👩‍👧‍👧'.repeat(31))
  assert.equal(await nick.getAttribute('aria-invalid'), 'true')
  assert.ok(await button('保存').isDisabled())
  await check('validation')
  await nick.fill(nickname)
  const signature = panel.locator('#profile-signature')
  await signature.fill('夏'.repeat(141))
  assert.equal(await signature.getAttribute('aria-invalid'), 'true')
  assert.ok(await button('保存').isDisabled())
  await signature.fill('')
  const file = panel.locator('input[type=file]')
  const png = {
    name: '头像.png',
    mimeType: 'image/png',
    buffer: createCanvas(320, 240).toBuffer('image/png'),
  }
  const crop = p.getByRole('dialog', { name: '调整头像' })
  await file.setInputFiles({ ...png, buffer: Buffer.from('invalid') })
  await crop.getByRole('alert').waitFor()
  await focused(button('关闭', crop))
  await button('关闭', crop).click()
  await focused(button('更换头像'))
  await file.setInputFiles(png)
  await button('放大', crop).waitFor()
  await focused(crop.locator('canvas'))
  await button('放大', crop).click()
  await check('crop')
  await button('重置', crop).click()
  assert.equal(await crop.getByRole('slider').getAttribute('aria-valuetext'), '100%')
  await p.keyboard.press('Escape')
  await focused(button('更换头像'))
  await file.setInputFiles(png)
  await button('使用头像', crop).click()
  await focused(button('更换头像'))
  await button('移除').click()
  assert.ok(await button('保存').isDisabled(), 'undoing a first avatar should leave a clean draft')
  await nick.fill('林夏')
  await button('取消').click()
  const discard = p.getByRole('dialog', { name: '放弃修改？' })
  await focused(button('取消', discard))
  await p.keyboard.press('Escape')
  await focused(button('取消'))
  assert.equal(await nick.inputValue(), '林夏')
  await button('取消').click()
  await button('放弃修改', discard).click()
  await focused(button('编辑资料'))

  // A refresh requested just before editing may arrive with another device's version.
  const endpoint = f.address + '/api/profiles/' + user.id
  const release = Promise.withResolvers()
  await p.route(
    endpoint,
    async (route) => {
      await release.promise
      await route.continue()
    },
    { times: 1 },
  )
  const started = p.waitForRequest(endpoint)
  await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  const held = await started
  try {
    await button('编辑资料').click()
    // Start the remote change only after the local draft has a base version.
    // A real profile invalidation may now arrive before the held response.
    await api(
      '/account/profile',
      {
        profileVersion: user.profileVersion,
        nickname: '异地更新',
        signature: '请保留这条签名',
        avatar: createCanvas(256, 256).toBuffer('image/png').toString('base64'),
      },
      200,
      'PATCH',
    )
  } finally {
    release.resolve()
  }
  await held.response()
  await settle()
  await nick.fill('保留本地草稿')
  await button('保存').click()
  await panel.getByText(/其他设备更新/).waitFor()
  await focused(button('重新载入'))
  assert.equal(await nick.inputValue(), '保留本地草稿')
  assert.equal((await api('/profiles/' + user.id)).signature, '请保留这条签名')
  await check('conflict')
  await button('重新载入').click()
  await button('放弃修改', discard).click()
  await p.waitForFunction(() => document.querySelector('#profile-nickname')?.value === '异地更新')
  await focused(nick)
  await button('移除').click()
  await button('撤销移除').click()
  assert.ok(await button('保存').isDisabled())
  await button('取消').click()
  await open(peer)
  assert.equal(await panel.locator('.open-project').count(), 1)
  assert.equal(await button('编辑资料').count(), 0)
  assert.equal(await search.count(), 0)
  await check('peer')
  await panel.locator('.open-project').click()
  await urls.wait(p, '/' + wide.id + '/board')
  await panel.waitFor({ state: 'detached' })
  // The newest shared project used to displace the one the viewer came from.
  // A private namesake must not affect the user's visible project numbers.
  await peer('/projects/join', await api('/projects/' + duplicate.id + '/invites', {}))
  await p.goto(urls.href('/' + duplicate.id + '/board?profile=' + user.id))
  await links.first().locator('.current').waitFor()
  assert.equal(await links.count(), 2)
  assert.ok((await links.first().innerText()).includes(duplicate.name))
  assert.equal(await panel.locator('.project-number').count(), 0)
  assert.equal(await panel.locator('.archived').count(), 0)
  await check('current shared project')
  assert.deepEqual(failures, [])
  console.log('PASS profile projects, narrow layouts, nested keyboard focus and project access')
} finally {
  await browser?.close()
  await f.cleanup()
}
