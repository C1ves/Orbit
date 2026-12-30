import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { chromium } from 'playwright'
import { fixture } from './fixture.mjs'
import { login } from './pi-session.mjs'
import { linkMap } from './urls.mjs'
import { button, waitUntil } from './windows-session.mjs'

process.env.PI_MODE = 'off'
const f = await fixture()
let browser
try {
  const account = (name, nickname) => login(f, { name, nickname, password: randomUUID() }, 'register')
  const viewer = await account('shareduser', '何杉')
  const guest = await account('visiting', '韩晓')
  const outside = await account('separate', '张棋')
  const { id, profileVersion } = (await guest('/me')).user
  const owner = (await viewer('/me')).user.id
  const project = async (name) => '/projects/' + (await viewer('/projects', { name })).id
  const add = async (base) => guest('/projects/join', await viewer(base + '/invites', {}))
  const remove = async (base) => {
    const path = base + '/members/' + id
    const { target, projectVersion, tasks } = await viewer(path + '/handoff')
    await viewer(path + '/remove', { version: target.version, projectVersion, tasks, recipient: null })
  }
  const one = await project('摄影小组'),
    two = await project('设计笔记')
  const third = await project('独立团队')
  await add(one)
  await add(two)
  const other = await outside('/projects', { name: '无关项目' })
  const urls = await linkMap(f)
  browser = await chromium.launch({ channel: process.env.ORBIT_BROWSER || 'chrome' })
  const p = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1200, height: 790 } })
  const faults = []
  p.on('pageerror', (e) => faults.push(e.name))
  p.setDefaultTimeout(8000)
  await p.addInitScript(() => {
    window.infoChanges = []
    window.ready = 0
    window.EventSource = class extends EventSource {
      constructor(url, opts) {
        super(url, opts)
        this.addEventListener('open', () => window.ready++)
        this.addEventListener('profiles', (event) => window.infoChanges.push(event.data))
      }
    }
  })
  await p.context().addCookies([{ url: f.address, name: 'orbit', value: viewer.cookie.split('=')[1] }])
  const panel = p.locator('.profile-page')
  const shared = panel.locator('.open-project')
  const hero = panel.locator('.hero')
  const denied = panel.getByText('暂时无法查看此主页')
  const ready = () => p.waitForFunction(() => window.ready > 0)
  const count = () => p.evaluate(() => window.infoChanges.length)
  const blank = async () => {
    await denied.waitFor()
    assert.equal(await hero.count(), 0)
    assert.equal(await shared.count(), 0)
    assert.doesNotMatch(await panel.innerHTML(), /韩晓|visiting|摄影小组|设计笔记|成员签名/)
  }
  await p.goto(f.address + '/?profile=' + id)
  await shared.nth(1).waitFor()
  await ready()
  const before = await count()
  await outside('/projects/' + other.id + '/archive', { version: 1 })
  await p.waitForTimeout(400)
  assert.equal(await count(), before, 'no hints about an unrelated project')
  await remove(one)
  await shared.nth(1).waitFor({ state: 'detached' })
  await panel.getByText('设计笔记', { exact: true }).waitFor()
  assert.equal(await shared.count(), 1)
  await guest(
    '/account/profile',
    { nickname: '韩晓同学', signature: '成员签名', profileVersion },
    200,
    'PATCH',
  )
  await panel.getByText('成员签名', { exact: true }).waitFor()
  assert.ok(
    await p.evaluate(
      () => window.infoChanges.length >= 2 && window.infoChanges.every((value) => value === '{}'),
    ),
  )
  // A response captured before departure must not repopulate a newer denial.
  const release = Promise.withResolvers()
  let held = false
  await p.route(
    f.address + '/api/profiles/' + id,
    async (route) => {
      const fresh = await route.fetch()
      assert.equal(fresh.status(), 200)
      held = true
      await release.promise
      await route.fulfill({ response: fresh }).catch(() => {})
    },
    { times: 1 },
  )
  try {
    await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
    await waitUntil(() => held, 'profile response before departure', 7500)
    await remove(two)
    await blank()
  } finally {
    release.resolve()
  }
  await p.waitForTimeout(200)
  await blank()
  const reinvite = await viewer(one + '/invites', { recipient: id })
  await guest('/projects/join', { code: reinvite.code })
  await hero.waitFor()
  const { id: trashed, version } = await viewer(one + '/trash', { name: '摄影小组', version: 1 })
  await blank()
  await viewer('/project-trash/' + trashed + '/restore', { version })
  await hero.waitFor()
  await p.context().setOffline(true)
  await panel.getByText('联网后才能查看其他成员的资料').waitFor()
  assert.equal(await hero.count(), 0)
  await p.context().setOffline(false)
  await hero.waitFor()
  assert.equal(await shared.count(), 1)
  // The visible workspace is not the one that gives access to this member.
  const board = third.replace('/projects/', '/')
  await p.goto(urls.href(board + '/board?profile=' + id))
  await hero.waitFor()
  await ready()
  await remove(one)
  await blank()
  // Editing your own identity must not be interrupted by changes in that project.
  await p.goto(f.address + '/?profile=' + owner)
  await hero.waitFor()
  await ready()
  await button(panel, '编辑资料').click()
  const draft = panel.locator('#profile-nickname')
  await draft.fill('保留草稿')
  const previous = await count()
  await viewer(two + '/archive', { version: 1 })
  await p.waitForFunction((old) => window.infoChanges.length > old, previous)
  assert.equal(await draft.inputValue(), '保留草稿')
  await button(panel, '取消').click()
  await button(p.getByRole('dialog', { name: '放弃修改？' }), '放弃修改').click()
  await panel.locator('.archived').waitFor()
  assert.equal(await shared.count(), 3)
  assert.deepEqual(faults, [])
  console.log(
    'PASS shared profiles above home and unrelated workspace, stale response, offline hiding, trash, restored membership and draft protection',
  )
} finally {
  await browser?.close()
  await f.cleanup()
}
