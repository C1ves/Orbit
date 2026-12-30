import assert from 'node:assert/strict'
import test from 'node:test'
import { dependencyNotices } from '../deploy/notices.mjs'

test('runtime notices contain license text for fonts, icons, assistants and native code', () => {
  const web = dependencyNotices('web')
  for (const text of [
    'The Inter Project Authors',
    'Adobe',
    'SIL OPEN FONT LICENSE',
    'Lucide Icons',
    'Cole Bemis',
    'Evan You',
  ])
    assert.ok(web.includes(text), text)
  const api = dependencyNotices('api')
  for (const text of [
    'Earendil Inc.',
    'TypeBox',
    'James Sumners',
    'LongYinan',
    'Google Inc.',
    'Apache License',
  ])
    assert.ok(api.includes(text), text)
})
