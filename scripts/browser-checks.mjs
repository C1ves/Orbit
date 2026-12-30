import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

// Use standalone tests here. Helpers in the full regression can depend on
// users, documents or browser state created by earlier steps in that run.
const scenarios = {
  language: [
    /^(?:i18n\.ts|labels\.ts|(?:server\.)?en\.json|shared\/DisplayOptions\.vue)$/,
    'language-browser.mjs',
  ],
  downloads: [/^(?:downloads\/|(?:downloads|releases)\.ts$)/, 'downloads-browser.mjs', '--smoke'],
  device: [/^(?:auth\/device\/|agents\/device\.ts$)/, 'device-browser.mjs'],
  agents: [/^(?:projects\/agents\/|agents(?:\/|\.ts$))/, 'agent-access.mjs'],
  account: [
    /^(?:security\/|auth\/(?:Mfa|Reauth|Security|Issued|Proof|Factor)|password\.ts$)/,
    'security-browser.mjs',
  ],
  profile: [/^(?:auth\/(?:Profile|Portrait)|profiles?\.ts$)/, 'profile-browser.mjs'],
  admin: [/^(?:admin\/|ops\/|(?:admin|ops)\.ts$)/, 'dashboard.mjs'],
  attachments: [
    /^(?:documents\/(?:DocumentView\.vue|documentFiles\.ts)|files\/(?:uploads|journal)\.ts|projects\/settings\/(?:UploadLimit|Activity)\.vue|project\/settings\.ts)$/,
    'document-attachments.mjs',
    '--smoke',
  ],
  files: [/^(?:files(?:\/|\.ts$)|tests\/files-browser\.mjs$)/, 'file-motion.mjs'],
  canvas: [/^(?:canvas\/|strokes\.ts$|tests\/canvas\.mjs$)/, 'files-canvas.mjs'],
  documents: [
    /^(?:documents\/|editors\/|documentHistory\.ts$|projects\/DocumentFolder\.vue$|tests\/docs\.mjs$)/,
    'document-folder.mjs',
  ],
  collaboration: [/^(?:collab|realtime)\.ts$/, 'http-browser.mjs'],
  friends: [/^(?:(?:direct|friends)\/|direct\.ts$|messages\/direct)/, 'friends-browser.mjs'],
  messages: [/^messages(?:\/|\.ts$)/, 'messages-browser.mjs'],
  members: [
    /^(?:projects\/(?:Members\.vue|settings\/(?:Member|Invites))|project\/(?:members|invites)\.ts$)/,
    'member-cards.mjs',
  ],
  projects: [/^projects\/(?:ProjectName|ProjectTools|ProjectDirectory)\.vue$/, 'project-names.mjs'],
  trash: [/^(?:projects\/ProjectTrash\.vue|project\/trash\.ts)$/, 'project-trash-browser.mjs'],
  assistant: [/^(?:assistant\/|pi(?:\/|\.ts$))/, 'pi-recovery.mjs'],
  tasks: [/^tasks\//, 'browser.mjs', '--smoke'],
}

export function scenarioFor(path) {
  const source = path.replace(/^(?:apps\/(?:web|api)\/src|packages\/contracts)\//, '')
  for (const [name, [match, file]] of Object.entries(scenarios)) {
    if (path === 'tests/' + file || match.test(source)) return name
  }
  // Shared inputs and the application shell exercise the main two-user workflow.
  return 'tasks'
}

export function commandsFor(names) {
  if (!Array.isArray(names) || !names.length) throw Error('Expected at least one browser check')
  return [...new Set(names)].map((name) => {
    if (typeof name !== 'string' || !Object.hasOwn(scenarios, name)) throw Error('Unknown browser check')
    return { name, args: scenarios[name].slice(1) }
  })
}

if (import.meta.main) {
  const requested = process.argv.slice(2)
  const names = requested.length ? requested : JSON.parse(process.env.ORBIT_CI_SCENARIOS ?? '["tasks"]')
  // A suite shares one loopback port, so its isolated databases run in sequence.
  for (const { name, args } of commandsFor(names)) {
    console.log('Browser check · ' + name)
    const [file, ...flags] = args
    const entry = fileURLToPath(new URL('../tests/' + file, import.meta.url))
    const result = spawnSync(process.execPath, [entry, ...flags], { stdio: 'inherit' })
    if (result.error) throw result.error
    if (result.status !== 0) process.exit(result.status ?? 1)
  }
}
