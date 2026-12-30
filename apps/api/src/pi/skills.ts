import { readFile } from 'node:fs/promises'
import { skills, type Skill } from '@orbit/contracts'
import { check } from '../db.ts'

export async function instructions(enabled: Skill[]) {
  const files = new Map<string, { description: string; body: string }>()
  for (const name of enabled) {
    if (!Object.hasOwn(skills, name)) continue
    const file = await readFile(new URL('../../skills/' + name + '/SKILL.md', import.meta.url), 'utf8')
    const [, meta, body] = file.replaceAll('\r\n', '\n').split('---')
    files.set(name, {
      description: meta.match(/^description:\s*(.+)/m)?.[1] || skills[name],
      body: body.trim(),
    })
  }
  return {
    catalog: [...files].map(([name, info]) => name + ' ' + info.description).join('\n'),
    load: (name: string) => {
      const entry = files.get(name)
      check(entry, 403, '技能不可用')
      return entry.body
    },
  }
}
