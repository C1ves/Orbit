import { tr } from '../i18n'
// The chart, date controls and details use the reporting zone even when an
// administrator is travelling. Bucket edges themselves come from PostgreSQL.
const zone = 'Asia/Shanghai'
const day = new Intl.DateTimeFormat('sv-SE', { timeZone: zone })
const time = new Intl.DateTimeFormat('sv-SE', {
  timeZone: zone,
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})
const seconds = new Intl.DateTimeFormat('sv-SE', {
  timeZone: zone,
  timeStyle: 'medium',
  hourCycle: 'h23',
})
export function date(value: string | number = Date.now()) {
  const d = new Date(value)
  return Number.isFinite(+d) ? day.format(d) : ''
}
export function clock(value: string) {
  return time.format(new Date(value))
}
export function shortDate(value: string | number) {
  return date(value).slice(5).replace('-', '/')
}
export function dateTime(value: string) {
  return shortDate(value) + ' ' + clock(value)
}
export function days(from: string, through: string) {
  const start = Date.parse(from + 'T00:00:00+08:00')
  const end = Date.parse(through + 'T00:00:00+08:00')
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return
  return { from: new Date(start).toISOString(), to: new Date(end + 86400000).toISOString() }
}
export function rangeLabel(from: string, to: string, precise = false) {
  const first = date(from)
  const last = date(Date.parse(to) - 1)
  if (!first || !last) return tr('请检查日期范围')
  if (!precise) return first === last ? first : first + ' – ' + last
  if (dateTime(from) === dateTime(to))
    return shortDate(from) + ' ' + seconds.format(new Date(from)) + ' – ' + seconds.format(new Date(to))
  return dateTime(from) + ' – ' + (first === date(to) ? clock(to) : dateTime(to))
}
