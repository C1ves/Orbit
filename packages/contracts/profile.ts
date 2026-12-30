export const passwordLength = { min: 8, max: 128 } as const
export const passwordLengthLabel = `${passwordLength.min}–${passwordLength.max} 个字符`
export const usernamePattern = /^[A-Za-z][A-Za-z0-9_]{2,23}$/
// Existing login names predate the stricter registration rule above.
export const accountNamePattern = /^[\p{L}\p{N}_.-]{1,24}$/u
export const usernameRule = '用户名须以英文字母开头，包含 3～24 位英文字母、数字或下划线'
export const nicknameRule = '昵称需为 1～30 个可见字符'
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
export function characterCount(text: string) {
  let n = 0
  for (const _ of graphemes.segment(text)) n++
  return n
}
const unsafe = /[\p{Cc}\p{Cs}\p{Bidi_Control}\p{Zl}\p{Zp}]/u
export function validNickname(value: string) {
  return (
    value.length <= 768 &&
    /[^\s\p{Default_Ignorable_Code_Point}\p{M}]/u.test(value) &&
    !unsafe.test(value) &&
    characterCount(value) <= 30
  )
}
export function validSignature(value: string) {
  return value.length <= 2048 && !unsafe.test(value.replaceAll('\n', '')) && characterCount(value) <= 140
}

export type User = { id: number; name: string }
export type Person = User & { nickname: string; hasAvatar: boolean; profileVersion: number }
export type Profile = Person & {
  signature: string
  projects: { id: number; name: string; role: 'owner' | 'admin' | 'member'; archived: boolean }[]
}
export function displayName(person: User & { nickname?: string }) {
  return person.nickname || person.name
}
export function accountLabel(person: User & { nickname?: string }) {
  const display = displayName(person)
  return display === person.name ? person.name : display + ' · @' + person.name
}
