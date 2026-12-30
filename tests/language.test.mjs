import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import {
  actions,
  events,
  states,
  roles,
  agentScopes,
  agentPresetLabels,
  skills,
  fileKinds,
  opsReasons,
  nicknameRule,
  usernameRule,
  passwordLengthLabel,
} from '../packages/contracts/index.ts'

const root = fileURLToPath(new URL('../apps/web/src/', import.meta.url))
const read = (name) => readFileSync(join(root, name), 'utf8')
const catalog = { ...JSON.parse(read('en.json')), ...JSON.parse(read('server.en.json')) }

test('English catalog covers literal UI messages and shared captions', () => {
  const missing = new Set()
  function check(key) {
    if (/\p{Script=Han}/u.test(key) && !catalog[key]) missing.add(key)
  }
  for (const file of readdirSync(root, { recursive: true })) {
    if (!/\.(ts|vue)$/.test(file)) continue
    for (const [, literal] of read(file).matchAll(/\btr\(\s*'((?:[^'\\]|\\.)*)'/g)) {
      check(literal.replaceAll('\\n', '\n').replaceAll("\\'", "'"))
    }
  }
  for (const labels of [
    actions,
    events,
    states,
    roles,
    agentScopes,
    agentPresetLabels,
    skills,
    fileKinds,
    opsReasons,
    [nicknameRule, usernameRule, passwordLengthLabel],
  ])
    Object.values(labels).forEach(check)
  assert.deepEqual([...missing], [])
})

test('English messages preserve placeholders without untranslated text', () => {
  const fields = (text) => [...text.matchAll(/\{\d+\}/g)].map((m) => m[0]).sort()
  for (const [key, translation] of Object.entries(catalog)) {
    assert.ok(translation.trim().length > 0, key)
    assert.doesNotMatch(translation, /\p{Script=Han}/u, key)
    assert.deepEqual(fields(translation), fields(key), key)
  }
})
