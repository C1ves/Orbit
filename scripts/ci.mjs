// Read the full Git diff, including deleted paths and both sides of renames.
// No GitHub API permissions, dependencies or platform SDKs needed here.
import { execFileSync } from 'node:child_process'
import { appendFileSync } from 'node:fs'
import { scenarioFor } from './browser-checks.mjs'

const automatic = ['api', 'deploy', 'smoke', 'windows', 'linux']
const shared = new Set([
  'package.json',
  'package-lock.json',
  'tsconfig.json',
  '.gitattributes',
  '.github/workflows/ci.yml',
  '.github/workflows/release.yml',
  'scripts/ci.mjs',
  'scripts/verify-release.mjs',
  'tests/ci.test.mjs',
])
const windows = new Set([
  'scripts/check-windows.ps1',
  'deploy/notices.mjs',
  'apps/web/vite.config.ts',
  'apps/web/package.json',
])
const hosting = new Set(['compose.yaml', 'compose.dev.yaml', '.dockerignore', '.env.example'])

export function selectChecks(paths, event = 'pull_request', manual = 'all') {
  const selected = new Set()
  const scenarios = new Set()
  const browser = (path) => {
    selected.add('smoke')
    scenarios.add(scenarioFor(path))
  }
  const add = (...names) => names.forEach((name) => selected.add(name))
  if (event === 'workflow_dispatch') {
    if (manual === 'all') add('api', 'deploy', 'e2e', 'files-and-visual', 'windows', 'linux')
    else if (manual === 'web') add('e2e', 'files-and-visual')
    else if (manual === 'files') add('files-and-visual')
    else if (manual === 'deploy') add('api', 'deploy')
    else if (automatic.includes(manual)) add(manual)
    else if (manual !== 'repository') throw Error('Unknown CI selection')
  } else if (paths === null) {
    // No reliable diff. Cover every platform without starting the manual suites.
    add(...automatic)
  } else {
    for (const path of paths) {
      if (shared.has(path) || path.startsWith('packages/contracts/')) {
        add('api', 'windows', 'linux')
        browser(path)
      }
      if (path.startsWith('apps/api/')) add('api')
      // Both CLI binaries embed these server messages.
      if (path === 'apps/web/src/server.en.json') add('windows', 'linux')
      if (/^apps\/(?:web|api)\//.test(path) || path === 'scripts/browser-checks.mjs') browser(path)
      if (
        windows.has(path) ||
        path.startsWith('clients/windows/') ||
        path.startsWith('apps/web/src/desktop/')
      )
        add('windows')
      if (/^clients\/(?:cli\/|windows\/Cli\/|Directory\.Build\.)/.test(path)) add('windows', 'linux')
      if (hosting.has(path) || (path.startsWith('deploy/') && !path.endsWith('.md')))
        add('api', 'deploy')
      if (
        /^(?:licenses\/|skills\/orbit-collaboration\/|docs\/AGENT(?:-QUICKSTART)?(?:\.en)?\.md$)/.test(
          path,
        )
      )
        add('api')
      if (!/^tests\/[^/]+\.mjs$/.test(path)) continue
      if (path === 'tests/language.test.mjs') continue // Runs in the dependency-free repository job.
      if (path.endsWith('.test.mjs')) add('api')
      else if (/^tests\/(?:prebuilt|cloud)-release\.mjs$/.test(path)) add('api', 'deploy')
      else if (path.startsWith('tests/windows-')) add('windows')
      else if (/^tests\/(?:cli-|device-roundtrip)/.test(path)) add('windows', 'linux')
      else browser(path)
      if (/^tests\/(?:fixture|pi-session|upstream|files-samples|urls)\.mjs$/.test(path)) add('api')
    }
    if (event === 'push' && selected.has('api')) add('deploy')
  }
  if (selected.has('smoke') && !scenarios.size) scenarios.add('tasks')
  const suites = ['smoke', 'e2e', 'files-and-visual'].filter((suite) => selected.has(suite))
  return {
    api: selected.has('api'),
    deploy: selected.has('deploy'),
    web: suites.length > 0,
    suites,
    scenarios: [...scenarios].sort(),
    windows: selected.has('windows'),
    linux: selected.has('linux'),
  }
}

export function changedPaths(base) {
  if (!/^[a-f0-9]{40}$/.test(base)) throw Error('Expected a full base SHA')
  // GitHub sends an all-zero before SHA when the branch has just been created.
  const args =
    base === '0'.repeat(40)
      ? ['ls-tree', '-r', '--name-only', '-z', 'HEAD']
      : ['diff', '--name-only', '--no-renames', '-z', base, 'HEAD', '--']
  return execFileSync('git', args, {
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
    .split('\0')
    .filter(Boolean)
}

if (import.meta.main) {
  const { GITHUB_EVENT_NAME: event, GITHUB_OUTPUT, GITHUB_STEP_SUMMARY, BASE, CHECKS } = process.env
  if (!GITHUB_OUTPUT) {
    console.log(selectChecks(process.argv.slice(2)))
  } else {
    let plan
    if (event === 'workflow_dispatch') plan = selectChecks([], event, CHECKS)
    else {
      let paths = null
      try {
        paths = changedPaths(BASE)
      } catch {
        console.log('::warning::Base unavailable. Running all automatic checks.')
      }
      plan = selectChecks(paths, event)
    }
    const lines = Object.entries(plan).map(([key, value]) => key + '=' + JSON.stringify(value))
    appendFileSync(GITHUB_OUTPUT, lines.join('\n') + '\n')
    const checks = [
      'repository',
      ...['api', 'deploy', 'windows', 'linux'].filter((key) => plan[key]),
      ...plan.suites.map((s) => (s === 'smoke' ? 'smoke (' + plan.scenarios.join(', ') + ')' : s)),
    ]
    const summary = '### Orbit CI\n\n' + checks.join(' · ') + '\n'
    console.log(summary)
    if (GITHUB_STEP_SUMMARY) appendFileSync(GITHUB_STEP_SUMMARY, summary)
  }
}
