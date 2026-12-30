import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { test } from 'node:test'
import { fixture } from './fixture.mjs'
import { launchDesktop, waitUntil } from './windows-session.mjs'

test(
  'Desktop language persists across WebView2 restarts',
  { skip: process.platform !== 'win32' },
  async (t) => {
    const f = await fixture()
    const profile = await mkdtemp(resolve('.local/language-'))
    const preference = join(profile, 'language.txt')
    const errors = []
    let app
    t.after(async () => {
      await app?.stop()
      await f.cleanup()
      await rm(profile, { recursive: true, force: true, maxRetries: 5 })
    })
    await writeFile(preference, 'en')
    for (const [heading, choice] of [
      ['Sign in', 'zh-CN'],
      ['登录', 'system'],
    ]) {
      app = await launchDesktop(f.address, profile, errors)
      const page = app.page
      await page.getByRole('heading', { name: heading, exact: true }).waitFor()
      await page.locator('.display-options > button').click()
      const saved = page.waitForResponse((r) => r.url().endsWith('/__orbit/language/' + choice))
      await page.locator('.display-pop select').selectOption(choice)
      assert.equal((await saved).status(), 204)
      await waitUntil(
        async () => (await readFile(preference, 'utf8')) === choice,
        'native language preference',
      )
      if (choice === 'zh-CN') await page.getByRole('heading', { name: '登录', exact: true }).waitFor()
      await app.stop()
      app = undefined
    }
    assert.deepEqual(errors, [])
  },
)
