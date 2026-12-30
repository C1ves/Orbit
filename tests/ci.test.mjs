import assert from 'node:assert/strict'
import test from 'node:test'
import { existsSync } from 'node:fs'
import { commandsFor } from '../scripts/browser-checks.mjs'
import { selectChecks, changedPaths } from '../scripts/ci.mjs'

function selected(paths, event, request) {
  const plan = selectChecks(paths, event, request)
  assert.equal(plan.web, plan.suites.length > 0)
  assert.ok(!plan.deploy || plan.api)
  assert.equal(plan.suites.includes('smoke'), plan.scenarios.length > 0)
  return ['api', 'deploy', ...plan.suites, 'windows', 'linux'].filter(
    (name) => plan[name] || plan.suites.includes(name),
  )
}

test('docs, issue templates and an independent client need no existing platform build', () => {
  const files = [
    'README.md',
    '.github/ISSUE_TEMPLATE/bug.yml',
    'docs/images/board.png',
    'clients/macos/Package.swift',
    'clients/macos/Orbit App/Some View.swift',
    'docs/MACOS.md',
    'tests/macos/StartupTests.swift',
    'THIRD_PARTY_NOTICES.md',
    '.github/workflows/macos.yml',
  ]
  for (const event of ['pull_request', 'merge_group', 'push']) {
    assert.deepEqual(selected(files, event), [])
    assert.deepEqual(selected(['clients/ios/README.md', 'clients/macos/a\nb']), [])
  }
})

test('platform checks follow actual shared build inputs and combine across directories', () => {
  assert.deepEqual(selected(['clients/windows/Desktop/MainWindow.xaml']), ['windows'])
  for (const path of [
    'clients/windows/Cli/DeviceFlow.cs',
    'clients/cli/build.ps1',
    'clients/Directory.Build.props',
  ])
    assert.deepEqual(selected([path]), ['windows', 'linux'])
  assert.deepEqual(selected(['apps/api/src/server.ts', 'clients/macos/Package.swift']), ['api', 'smoke'])
  assert.deepEqual(selected(['apps/web/src/App.vue']), ['smoke'])
  assert.deepEqual(selected(['compose.yaml']), ['api', 'deploy'])
  assert.deepEqual(selected(['tests/urls.test.mjs']), ['api'])
  assert.deepEqual(selected(['docs/AGENT-QUICKSTART.en.md']), ['api'])
})

test('automatic browser checks use a single smoke job, including on main', () => {
  for (const event of ['pull_request', 'merge_group', 'push']) {
    const api = event === 'push' ? ['api', 'deploy'] : ['api']
    for (const path of [
      'apps/web/src/App.vue',
      'apps/web/src/files/Upload.vue',
      'apps/web/src/downloads/download.css',
      'apps/web/src/canvas/commands.ts',
      'tests/browser.mjs',
      'tests/device-browser.mjs',
      'tests/downloads-browser.mjs',
      'tests/open-login.mjs',
      'tests/visual.mjs',
      'tests/files-browser.mjs',
      'tests/pi-history.mjs',
    ])
      assert.deepEqual(selected([path], event), ['smoke'], path)
    assert.deepEqual(selected(['apps/web/src/en.json'], event), ['smoke'])
    assert.deepEqual(selected(['apps/web/src/server.en.json'], event), ['smoke', 'windows', 'linux'])
    assert.deepEqual(selected(['tests/language.test.mjs'], event), [])
    assert.deepEqual(selected(['apps/web/src/desktop/files.ts'], event), ['smoke', 'windows'])
    assert.deepEqual(selected(['tests/fixture.mjs', 'tests/menus.mjs'], event), [...api, 'smoke'])
    for (const path of [
      'package.json',
      'package-lock.json',
      'packages/contracts/messages.ts',
      'scripts/ci.mjs',
      '.github/workflows/ci.yml',
    ])
      assert.deepEqual(
        selected([path, 'tests/visual.mjs'], event),
        [...api, 'smoke', 'windows', 'linux'],
        path,
      )
  }
})

test('a focused browser check follows the feature on PRs, merge queues and main', () => {
  const cases = {
    language: [
      'apps/web/src/i18n.ts',
      'apps/web/src/labels.ts',
      'apps/web/src/shared/DisplayOptions.vue',
      'apps/web/src/en.json',
      'apps/web/src/server.en.json',
    ],
    downloads: [
      'apps/web/src/downloads/DownloadPage.vue',
      'apps/api/src/downloads.ts',
      'packages/contracts/releases.ts',
    ],
    device: ['apps/web/src/auth/device/DevicePage.vue', 'apps/api/src/agents/device.ts'],
    agents: ['apps/web/src/projects/agents/GrantScopes.vue'],
    account: ['apps/web/src/auth/SecurityDialog.vue', 'apps/api/src/security/passwords.ts'],
    profile: ['apps/web/src/auth/ProfilePage.vue'],
    admin: ['apps/web/src/admin/Overview.vue', 'apps/api/src/ops/overview.ts'],
    attachments: [
      'apps/web/src/documents/DocumentView.vue',
      'apps/web/src/files/uploads.ts',
      'apps/web/src/files/journal.ts',
      'apps/web/src/projects/settings/UploadLimit.vue',
      'apps/web/src/projects/settings/Activity.vue',
      'apps/api/src/project/settings.ts',
    ],
    files: ['apps/web/src/files/UploadTray.vue', 'tests/files-browser.mjs'],
    canvas: ['apps/web/src/canvas/CanvasView.vue'],
    documents: ['apps/web/src/projects/DocumentFolder.vue', 'apps/web/src/editors/RoomView.vue'],
    collaboration: ['apps/api/src/collab.ts'],
    messages: ['apps/web/src/messages/MessageCenter.vue', 'packages/contracts/messages.ts'],
    friends: ['apps/web/src/direct/DirectView.vue', 'apps/api/src/messages/direct.ts'],
    members: ['apps/api/src/project/invites.ts', 'apps/web/src/projects/settings/MemberMenu.vue'],
    projects: ['apps/web/src/projects/ProjectName.vue'],
    trash: ['apps/web/src/projects/ProjectTrash.vue'],
    assistant: ['apps/web/src/assistant/Assistant.vue'],
    tasks: ['apps/web/src/tasks/TaskForm.vue', 'packages/contracts/index.ts', 'apps/web/src/App.vue'],
  }
  for (const [name, paths] of Object.entries(cases)) {
    const [
      {
        args: [file],
      },
    ] = commandsFor([name])
    assert.ok(existsSync(new URL('./' + file, import.meta.url)), file)
    for (const event of ['pull_request', 'merge_group', 'push']) {
      for (const path of [...paths, 'tests/' + file])
        assert.deepEqual(selectChecks([path], event).scenarios, [name], path)
    }
  }
  assert.deepEqual(selectChecks(null).scenarios, ['tasks'])
  assert.deepEqual(selectChecks([], 'workflow_dispatch', 'smoke').scenarios, ['tasks'])
})

test('browser selections share a build, deduplicate scenarios and reject arbitrary commands', () => {
  const paths = ['apps/web/src/downloads/download.css', 'tests/downloads-browser.mjs']
  assert.deepEqual(selected(paths), ['smoke'])
  assert.deepEqual(selectChecks(paths).scenarios, ['downloads'])
  paths.push('apps/web/src/tasks/TaskForm.vue')
  assert.deepEqual(selected(paths), ['smoke'])
  assert.deepEqual(selectChecks(paths).scenarios, ['downloads', 'tasks'])
  assert.deepEqual(
    commandsFor(['downloads', 'tasks', 'downloads']).map(({ args }) => args),
    [
      ['downloads-browser.mjs', '--smoke'],
      ['browser.mjs', '--smoke'],
    ],
  )
  for (const invalid of [[], null, 'tasks', ['unknown'], ['constructor'], ['../other.mjs']])
    assert.throws(() => commandsFor(invalid), /browser check/)
})

test('the first push selects the files in the new commit without a comparison base', () => {
  if (!existsSync(new URL('../.git', import.meta.url))) return
  const files = changedPaths('0'.repeat(40))
  assert.ok(files.includes('tests/ci.test.mjs'))
  assert.ok(files.includes('package.json'))
  assert.ok(!files.some((path) => path.startsWith('.local/') || path.startsWith('node_modules/')))
  const plan = selectChecks(files, 'push')
  assert.ok(plan.scenarios.includes('downloads') && plan.scenarios.includes('language'))
  assert.deepEqual(plan.suites, ['smoke'])
})

test('an unavailable base covers all automatic checks without expanding browser coverage', () => {
  for (const event of ['pull_request', 'merge_group', 'push']) {
    assert.deepEqual(selected(null, event), ['api', 'deploy', 'smoke', 'windows', 'linux'])
    assert.deepEqual(selected([], event), [])
  }
})

test('manual CI can isolate one platform and cannot publish', () => {
  const manual = (name) => selected([], 'workflow_dispatch', name)
  assert.deepEqual(manual('repository'), [])
  for (const job of ['windows', 'linux', 'smoke', 'api']) assert.deepEqual(manual(job), [job])
  assert.deepEqual(manual('files'), ['files-and-visual'])
  assert.deepEqual(manual('web'), ['e2e', 'files-and-visual'])
  assert.deepEqual(manual('deploy'), ['api', 'deploy'])
  assert.deepEqual(manual('all'), ['api', 'deploy', 'e2e', 'files-and-visual', 'windows', 'linux'])
  assert.throws(() => manual('release'), /Unknown/)
  assert.throws(() => changedPaths('main'), /SHA/)
})
