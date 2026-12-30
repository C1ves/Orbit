import { tr } from '../i18n'
import { me } from '../auth/session'

// A leading mention is already conveyed by the badge. Only shorten this
// account's exact handle, and only in previews that have that context.
export function excerptText(body: string, marked: boolean) {
  const user = me.value?.user
  if (!marked || !user) return body
  const match = /^@([a-z][a-z0-9_]{2,23})(?![a-z0-9_])[\s，,：:]*/i.exec(body)
  if (match?.[1].toLowerCase() !== user.name.toLowerCase()) return body
  return body.slice(match[0].length) || tr('提到了你')
}
