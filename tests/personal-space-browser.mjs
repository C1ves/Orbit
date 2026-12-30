import { openLogin } from './open-login.mjs'
import assert from 'node:assert/strict'
import { randomUUID as key } from 'node:crypto'
import { mkdtemp, rm, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { login, room } from './pi-session.mjs'
import { button, signIn, waitUntil } from './windows-session.mjs'
import { linkMap } from './urls.mjs'

const dir = await mkdtemp(join(tmpdir(), 'orbit-work-'))
process.env.ORBIT_UPLOADS = dir
process.env.PI_FORCE_OFF = '1'
const { fixture } = await import('./fixture.mjs')
let f, browser
try {
  f = await fixture()
  const reader = { name: 'harbor', password: key(), nickname: '读书人的名字确实比较长' }
  const editor = await login(f, { name: 'study_host', password: key(), nickname: '林夏' }, 'register')
  const member = await login(f, reader, 'register')
  const uid = (await member('/me')).user.id
  const peer = (await editor('/me')).user.id
  browser = await chromium.launch({ channel: process.env.ORBIT_BROWSER || 'chrome' })
  const p = await browser.newPage({
    locale: 'zh-CN',
    viewport: { width: 1280, height: 720 },
    reducedMotion: 'reduce',
  })
  p.setDefaultTimeout(10500)
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  const nav = (id) => p.locator('[data-section="' + id + '"]')
  const go = async (id) => {
    await nav(id).click()
    await p.locator('[data-section="' + id + '"][aria-current="page"]').waitFor()
  }
  const settle = () =>
    p.evaluate(async () => {
      await document.fonts.ready
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    })
  async function layout(label, width = 1280, height = 720, scale = 100) {
    await p.setViewportSize({ width, height })
    await p.evaluate((scale) => {
      document.documentElement.style.fontSize = scale + '%'
    }, scale)
    await settle()
    const bad = await p.evaluate(() => {
      const problems = []
      const grid =
        'html,.home,.home-bar,.home-band,.home-pane,.home-links,.home-links button,.personal-tools,.work-page,.project-meta,.project-card,.project-corner,.project-line,.completion,.materials,.dm-compose,.dm-editor,.dm-field,.home-actions,.home-top,.my-handle,.add-line,.contact-row,.agenda-tools,.agenda-task,.agenda-meta,.friend-tabs,.friend-title,.project-inbox,.inbox-item,.inbox-subject,.inbox-filters'
      for (const el of document.querySelectorAll(grid)) {
        const b = el.getBoundingClientRect()
        if (b.width && (el.scrollWidth > el.clientWidth + 2 || b.left < -1 || b.right > innerWidth + 1))
          problems.push(el.className + ' ' + el.clientWidth + '/' + el.scrollWidth)
      }
      const nav = document.querySelector('.home-links')?.getBoundingClientRect()
      const tools = document.querySelector('.personal-tools')?.getBoundingClientRect()
      if (nav && tools && nav.top < tools.bottom - 1 && tools.left < nav.right - 1)
        problems.push('tools overlap navigation')
      for (const card of document.querySelectorAll('.project-card')) {
        const footer = card.querySelector('.project-meta').getBoundingClientRect()
        if (card.getBoundingClientRect().bottom - footer.bottom > 95) problems.push('stretched card')
      }
      return problems
    })
    assert.deepEqual(bad, [], label + ' at ' + width + ' ' + scale + '% ' + bad.join('; '))
  }
  const requests = []
  p.on('request', (r) => {
    const path = new URL(r.url()).pathname
    if (path === '/api/me/agenda' || path === '/api/me/materials') requests.push(path)
  })
  await p.addInitScript(() => {
    const Source = EventSource
    window.materialSignals = []
    window.EventSource = class extends Source {
      constructor(...args) {
        super(...args)
        this.addEventListener('materials', (e) => window.materialSignals.push(e.data))
      }
    }
  })
  await openLogin(p, f.address)
  await signIn(p, reader)
  const landing = p.locator('[data-section="projects"][aria-current="page"]')
  await landing.waitFor()
  await button(p, '创建项目').waitFor()
  const oldPanels = p.locator(
    '.home-brief,.home-shortcuts,.home-communication,.recent-materials,.resume-work,.home-talk,.home .inbox-button,[data-section="overview"],[data-section="materials"]',
  )
  assert.equal(await oldPanels.count(), 0)
  assert.deepEqual(
    await p
      .locator('.home-links button')
      .evaluateAll((rows) => rows.map((el) => el.getAttribute('aria-label'))),
    ['我的项目', '待办任务', '好友对话', '项目消息', '好友'],
  )
  assert.equal(
    await p.locator('.project-card,.direct-view,.full-agenda,.project-inbox,.contacts').count(),
    0,
  )
  for (const width of [1280, 1061, 940, 760, 460, 320]) await layout('empty', width, 720, 125)
  const account = button(p, '账号菜单')
  const menu = p.getByRole('group', { name: '账号操作', exact: true })
  for (const width of [1280, 320]) {
    await layout('account', width, 720, 125)
    await account.press('Enter')
    await menu.waitFor()
    await settle()
    const rect = await menu.boundingBox()
    assert.ok(rect.width < 260 && rect.x >= 0 && rect.x + rect.width <= width, 'compact account menu')
    await p.keyboard.press('ArrowDown')
    assert.equal(await button(menu, '个人主页').evaluate((el) => el === document.activeElement), true)
    await p.keyboard.press('Escape')
    await menu.waitFor({ state: 'hidden' })
    assert.equal(await account.evaluate((el) => el === document.activeElement), true)
  }
  for (const old of ['overview', 'materials', 'invalid', 'invalid&peer=' + peer]) {
    await p.goto(f.address + '/?tab=' + old)
    await landing.waitFor()
  }
  await layout('desktop')
  await nav('projects').hover()
  await p.waitForTimeout(580)
  assert.equal(await p.getByRole('tooltip').count(), 0)
  assert.equal(await nav('projects').getAttribute('title'), null)
  async function switchSections(reducedMotion) {
    await p.emulateMedia({ reducedMotion })
    await settle()
    // Reversing immediately can put the indicator back at its actual position
    // before it has moved a frame. Move in one direction, then return by key.
    const steps = ['direct', 'inbox', 'friends']
    const samples = await p.locator('.home-links').evaluate(async (links, steps) => {
      const samples = []
      for (const tab of steps) {
        links.querySelector('[data-section="' + tab + '"]').click()
        await new Promise(requestAnimationFrame)
        const markers = links.getAnimations({ subtree: true }).filter((a) => a.id === 'orbit-current')
        samples.push({
          current: links.querySelector('[aria-current=page]')?.dataset.section,
          frames: markers.map((a) => a.effect.getKeyframes()[0].transform),
        })
      }
      return samples
    }, steps)
    assert.deepEqual(
      samples.map((s) => s.current),
      steps,
    )
    for (const { frames } of samples) {
      assert.equal(frames.length, reducedMotion === 'reduce' ? 0 : 1)
      if (frames.length) assert.match(frames[0], /^translateX\(/)
    }
    await nav('projects').press('Enter')
    await landing.waitFor()
    assert.equal(await nav('projects').evaluate((el) => el === document.activeElement), true)
  }
  await switchSections('reduce')
  await switchSections('no-preference')
  await p.emulateMedia({ reducedMotion: 'reduce' })
  await settle()
  const navPositions = () =>
    p.locator('.home-links button').evaluateAll((buttons) =>
      buttons.map((el) => {
        const { x, y, width, height } = el.getBoundingClientRect()
        return [x, y, width, height]
      }),
    )
  const withoutBadges = await navPositions()
  console.log('PASS quick personal tab changes use one horizontal marker and respect reduced motion')
  const name = '2027 学年联合研究课题 · ' + '团队设计和整理资料'.repeat(7) + ' · 春季课题'
  const joinProject = async () => {
    const { id } = await editor('/projects', { name })
    await member('/projects/join', await editor('/projects/' + id + '/invites', {}))
    return id
  }
  const id = await joinProject(),
    path = '/projects/' + id
  await p.locator('.project-card .entry').waitFor()
  await layout('one')
  const second = await joinProject()
  const doc = await editor(path + '/resources', { kind: 'doc', name: '初稿与每周共读计划', key: key() })
  const canvas = await editor(path + '/resources', { kind: 'canvas', name: '活动白板', key: key() })
  const upload = new FormData()
  const filename = '第三章 样本记录表 (修订版).原始数据',
    original = '用于检查下载文件名和正文'
  upload.set('file', new Blob([original]), filename)
  const folder = await editor(path + '/files/folders', { name: '实验原始数据', key: key() })
  const res = await fetch(
    f.address + '/api' + path + '/files/upload?key=' + key() + '&parent=' + folder.id,
    {
      method: 'POST',
      body: upload,
      headers: { origin: f.address, cookie: editor.cookie, 'x-orbit': '1' },
    },
  )
  assert.equal(res.status, 200)
  const actions = button(p, '项目操作，项目 #' + id)
  const project = p.locator('.project-card').filter({ has: actions })
  await project.getByText('1 个文件', { exact: true }).waitFor()
  assert.equal(await p.getByText(filename, { exact: true }).count(), 0)
  const active = await room(f, editor, id, doc.id)
  const updated = '这是另一位成员刚写下的读书笔记'
  try {
    active.doc.getText('source').insert(0, updated)
    await active.sync()
    await p.waitForFunction(() => window.materialSignals.length > 0)
    const signals = await p.evaluate(() => window.materialSignals)
    assert.ok(
      signals.length && signals.every((value) => value === '{}'),
      'material events carry no text',
    )
  } finally {
    await active.close()
  }
  assert.equal(await p.getByText(updated, { exact: false }).count(), 0)
  console.log('PASS projects open by default, legacy links, empty accounts, private material signals')
  const connect = async (auth, body) => {
    await auth('/friends/requests', { name: reader.name })
    const incoming = (await member('/friends')).incoming[0]
    await member('/friends/requests/' + incoming.id + '/accept', {})
    await auth('/direct/' + uid, { key: key(), body })
  }
  const firstText = '这次共读约在几点？'
  await connect(editor, firstText)
  const same = await login(f, { name: 'spring_circle', nickname: '林夏', password: key() }, 'register')
  await connect(same, '关于分组，我有个建议。')
  const guest = await login(
    f,
    { name: 'a_very_long_account_1234', nickname: '来自另一个小组的新朋友', password: key() },
    'register',
  )
  await guest('/friends/requests', { name: reader.name })
  await nav('friends').locator('b').filter({ hasText: /^1$/ }).waitFor()
  await editor(path + '/messages', { key: key(), body: '@harbor 第三章整理好了' })
  await editor('/projects/' + second + '/messages', { key: key(), body: '小组周报更新啦' })
  for (const title of [
    '整理第三章的学习笔记',
    '补充文档中的插图',
    '核对每组的书单',
    '准备周末分享活动',
  ]) {
    await editor(path + '/tasks', { key: key(), title, assignee: uid, due: '2030-01-08' })
  }
  await project.getByText('已完成 0 / 4', { exact: true }).waitFor()
  await nav('direct').locator('b').filter({ hasText: /^2$/ }).waitFor()
  await nav('inbox').locator('b').filter({ hasText: /^2$/ }).waitFor()
  assert.deepEqual(await navPositions(), withoutBadges, 'new unread counters keep tabs in position')
  assert.deepEqual(requests, [], 'project selection never fetches agenda or recent material feeds')
  assert.equal(await oldPanels.count(), 0)
  assert.equal(await p.locator('.projects .project-card').count(), 2)
  assert.equal(await p.locator('.project-card .project-number').count(), 2)
  assert.doesNotMatch(
    await p.locator('body').innerText(),
    /共读约在|第三章整理|核对每组|实验原始数据|活动白板|样本记录表/,
  )
  assert.equal(await p.locator('.project-card [data-destination]').count(), 0)
  for (const width of [1536, 1280, 1220, 1100, 1061, 960, 940, 760, 689, 600, 435, 356, 320]) {
    await p.emulateMedia({ colorScheme: width % 2 ? 'dark' : 'light' })
    for (const size of [100, 125]) await layout('active', width, 745, size)
  }
  await layout('desktop')
  assert.equal(
    (await member('/direct')).items.reduce((n, v) => n + v.unread, 0),
    2,
    'previews must not mark conversations read',
  )
  await go('direct')
  const contact = p.locator('[data-peer-id="' + peer + '"]')
  await contact.getByText('@study_host', { exact: true }).waitFor()
  assert.equal(await p.locator('.project-card,.agenda-task,.contact-row,.project-inbox').count(), 0)
  await contact.click()
  await p.locator('.dm-entry').filter({ hasText: firstText }).waitFor()
  await layout('chat')
  await p.goBack()
  await contact.waitFor()
  await p.setViewportSize({ width: 360, height: 718 })
  await contact.click()
  await p.locator('.direct-view .dm-compose').waitFor()
  await button(p, '返回私信列表').click()
  await waitUntil(
    () => contact.evaluate((el) => document.activeElement === el),
    'focus restored on return',
  )
  await layout('back')
  await p.goto(f.address + '/?tab=overview&peer=' + peer)
  await p.locator('.dm-entry').filter({ hasText: firstText }).waitFor()
  assert.equal(await nav('direct').getAttribute('aria-current'), 'page')
  await go('agenda')
  const rows = p.locator('.work-agenda .agenda-task')
  await rows.nth(3).waitFor()
  const searchTasks = p.getByLabel('搜索待办', { exact: true })
  await searchTasks.fill('并不存在的任务')
  await button(p, '清除筛选').waitFor()
  await searchTasks.fill('书单')
  await rows.filter({ hasText: '书单' }).waitFor()
  assert.equal(await rows.count(), 1)
  await searchTasks.press('Escape')
  await rows.nth(3).waitFor()
  await button(p, '进行中').click()
  await button(p, '清除筛选').click()
  await rows.nth(3).waitFor()
  for (const width of [1280, 860, 438, 320]) await layout('tasks', width, 740, 125)
  await go('friends')
  await p.locator('.contacts').waitFor()
  for (const width of [1061, 820, 620, 320]) await layout('friends', width, 740, 125)
  await go('inbox')
  await p.locator('.inbox-item').filter({ hasText: '第三章整理好了' }).waitFor()
  for (const width of [1280, 760, 480, 320]) await layout('inbox', width, 740, 125)
  await go('projects')
  await layout('desktop')
  console.log(
    'PASS task filtering, 125% text, private chat, friend list, scoped project inbox and navigation',
  )
  const urls = await linkMap(f)
  const back = async () => {
    await button(p, '回到个人空间').click()
    await landing.waitFor()
    await project.locator('.last-opened').waitFor()
    assert.ok(await project.evaluate((el) => el === el.parentElement.firstElementChild))
  }
  const resume = project.locator('.entry')
  const visit = async (view) => {
    await actions.click()
    await p.locator('.destinations [data-destination="' + view + '"]').click()
    await p.locator('.shell').waitFor()
    assert.equal(await p.locator('.home-band').count(), 0)
  }
  await visit('files')
  await button(p, '打开文件夹 · 实验原始数据').click()
  await button(p, '预览 · ' + filename).click()
  await p.getByText('此类型不支持在线预览').waitFor()
  const [dl] = await Promise.all([p.waitForEvent('download'), button(p, '下载此版本').click()])
  assert.equal(dl.suggestedFilename(), filename)
  assert.equal(await readFile(await dl.path(), 'utf8'), original)
  await button(p, '关闭预览').click()
  await back()
  await resume.click()
  await button(p, '预览 · ' + filename).waitFor()
  await back()
  await visit('canvas')
  await p.locator('.surface canvas').first().waitFor()
  if (urls.path(p.url()) !== '/' + id + '/canvas/' + canvas.id)
    await p.goto(urls.href('/' + id + '/canvas/' + canvas.id))
  await p.locator('.surface canvas').first().waitFor()
  await back()
  await resume.click()
  await urls.wait(p, '/' + id + '/canvas/' + canvas.id)
  await p.goto(urls.href('/' + id + '/doc/' + doc.id))
  await p.locator('article .cm-content').filter({ hasText: updated }).first().waitFor()
  await back()
  await p.reload()
  await landing.waitFor()
  await project.locator('.last-opened').waitFor()
  await layout('resume long project', 1061, 740, 125)
  await layout('resume long project', 320, 720, 125)
  await layout('resume')
  await resume.click()
  await urls.wait(p, '/' + id + '/doc/' + doc.id)
  await back()
  await visit('files')
  await button(p, '打开文件夹 · 实验原始数据').click()
  await button(p, '预览 · ' + filename).waitFor()
  await back()
  await editor(path + '/files/batch', { ids: [folder.id], action: 'trash', key: key() })
  await resume.click()
  await urls.wait(p, '/' + id + '/files')
  await p.getByText('还没有共享文件').waitFor()
  assert.equal(await button(p, '预览 · ' + filename).count(), 0)
  await p.goto(urls.href('/' + id + '/files/' + folder.id))
  await p.getByText('文件夹已移除', { exact: true }).waitFor()
  await button(p, '返回共享文件').click()
  await p.getByText('还没有共享文件').waitFor()
  await back()
  const targetPath = path + '/members/' + uid
  const { target, tasks, projectVersion } = await editor(targetPath + '/handoff')
  await editor(targetPath + '/remove', {
    version: target.version,
    projectVersion,
    tasks: tasks.map(({ id, version }) => ({ id, version })),
    recipient: peer,
  })
  await project.waitFor({ state: 'detached' })
  await p.locator('.project-card').nth(1).waitFor({ state: 'detached' })
  assert.equal(await resume.count(), 0)
  assert.equal(await p.locator('.resumed').count(), 0)
  await go('inbox')
  await p.locator('.inbox-item').filter({ hasText: '小组周报更新啦' }).waitFor()
  assert.equal(await p.locator('.inbox-item').count(), 1)
  assert.doesNotMatch(
    await p.locator('body').innerText(),
    /初稿与每周共读计划|活动白板|第三章整理好了|样本记录表/,
  )
  await go('direct')
  await contact.waitFor()
  assert.ok(!requests.includes('/api/me/materials'))
  assert.deepEqual(errors, [])
  console.log(
    'PASS file isolation, original filename, deep link to board and document, live file and membership removal',
  )
} finally {
  await browser?.close()
  await f?.cleanup()
  await rm(dir, { recursive: true, force: true })
}
